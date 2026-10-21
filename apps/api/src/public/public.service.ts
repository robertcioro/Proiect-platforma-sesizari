import { randomUUID } from 'node:crypto';
import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { formatRegistration } from '@sesizo/shared';
import { schema, withTenant, type Db } from '@sesizo/db';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { AppConfig } from '../config.js';
import { reportReceivedMessage } from '../mail/emails.js';
import { Notifier } from '../mail/notifier.js';
import { CONFIG, DB, STORAGE } from '../tokens.js';
import { EmailVerificationService } from './email-verification.service.js';
import { legalDeadline, makeTrackingToken, trackingUrl } from './tracking.js';
import { storageKey, type FileStorage } from '../storage/storage.js';
import { InvalidPhotoError, processPhoto, type ProcessedPhoto } from './photo.js';
import { nextRegistration, nextReportCode } from './report-code.js';
import { readPrivacy, type PrivacySettings } from '../privacy/privacy.service.js';

const { categories, reports, attachments, reportStatusHistory } = schema;

const collator = new Intl.Collator('ro', { sensitivity: 'base' });

export interface MapCenter {
  lat: number;
  lng: number;
  zoom: number;
}

export interface PublicInstitution {
  institutionId: string;
  slug: string;
  name: string;
  branding: Record<string, unknown>;
  map: MapCenter | null;
  privacy: PrivacySettings;
}

export interface NewReportInput {
  categoryId: string;
  lat: number;
  lng: number;
  description?: string | undefined;
  address?: string | undefined;
  /** Token primit după confirmarea emailului cu cod (obligatoriu). */
  emailToken: string;
}

@Injectable()
export class PublicService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(STORAGE) private readonly storage: FileStorage,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly verification: EmailVerificationService,
    private readonly notifier: Notifier,
  ) {}

  /** Toate primăriile listate, sortate alfabetic în română (Ș după S, Ț după T etc.). */
  async listInstitutions(): Promise<Array<{ slug: string; name: string }>> {
    const rows = await this.db.execute<{ slug: string; name: string }>(
      sql`select slug, name from public_list_institutions()`,
    );
    return [...rows].sort((a, b) => collator.compare(a.name, b.name));
  }

  async findInstitution(slug: string): Promise<PublicInstitution> {
    const [row] = await this.db.execute<{
      institution_id: string;
      slug: string;
      name: string;
      branding: Record<string, unknown>;
      map: Partial<MapCenter> | null;
      privacy: unknown;
    }>(sql`select * from public_find_institution(${slug})`);
    if (!row)
      throw new NotFoundException({
        code: 'institution_not_found',
        message: 'Primăria nu a fost găsită.',
      });
    return {
      institutionId: row.institution_id,
      slug: row.slug,
      name: row.name,
      branding: row.branding,
      map: validMap(row.map),
      privacy: readPrivacy({ privacy: row.privacy }),
    };
  }

  /** Pagina publică a primăriei: nume, branding, categorii active. */
  async institutionPage(slug: string) {
    const inst = await this.findInstitution(slug);
    const cats = await withTenant(this.db, inst.institutionId, (tx) =>
      tx
        .select({ id: categories.id, name: categories.name, examples: categories.examples })
        .from(categories)
        .where(and(eq(categories.institutionId, inst.institutionId), eq(categories.isActive, true)))
        .orderBy(asc(categories.position), asc(categories.name)),
    );
    return {
      slug: inst.slug,
      name: inst.name,
      branding: publicBranding(inst.branding),
      map: inst.map,
      // Pentru pagina „Date personale” (informații publice, puse de primărie).
      privacy: inst.privacy,
      categories: cats,
    };
  }

  async createReport(
    slug: string,
    input: NewReportInput,
    photo: Buffer | undefined,
  ): Promise<{ code: string; status: 'new'; trackingToken: string; registration: string }> {
    const inst = await this.findInstitution(slug);

    // Poza se prelucrează ÎNAINTE de a deschide tranzacția (operație lentă).
    let processed: ProcessedPhoto | undefined;
    if (photo) {
      try {
        processed = await processPhoto(photo);
      } catch (e) {
        if (e instanceof InvalidPhotoError) {
          throw new BadRequestException({ code: 'invalid_photo', message: e.message });
        }
        throw e;
      }
    }

    const created = await withTenant(this.db, inst.institutionId, async (tx) => {
      // Emailul verificat (token de unică folosință) + limita de sesizări pe zi.
      const email = await this.verification.consume(tx, inst.institutionId, input.emailToken);

      const [category] = await tx
        .select({ id: categories.id, slaHours: categories.slaHours })
        .from(categories)
        .where(
          and(
            eq(categories.id, input.categoryId),
            eq(categories.institutionId, inst.institutionId),
            eq(categories.isActive, true),
          ),
        );
      if (!category) {
        throw new BadRequestException({
          code: 'invalid_category',
          message: 'Categoria nu există la această primărie.',
        });
      }

      const reportId = randomUUID();
      const code = await nextReportCode(tx, inst.institutionId);
      // Numărul de înregistrare oficial, din registrul instituției, în momentul primirii.
      const registration = await nextRegistration(tx, inst.institutionId);
      await tx.insert(reports).values({
        id: reportId,
        institutionId: inst.institutionId,
        code,
        categoryId: category.id,
        description: input.description ?? null,
        location: { x: input.lng, y: input.lat },
        reporterEmail: email,
        addressText: input.address ?? null,
        registrationNumber: registration.number,
        registrationDate: registration.date,
        dueAt: new Date(Date.now() + category.slaHours * 3_600_000),
      });
      await tx.insert(reportStatusHistory).values({
        institutionId: inst.institutionId,
        reportId,
        fromStatus: null,
        toStatus: 'new',
      });

      if (processed) {
        const fileId = randomUUID();
        const key = storageKey(inst.institutionId, reportId, fileId);
        await tx.insert(attachments).values({
          id: fileId,
          institutionId: inst.institutionId,
          reportId,
          kind: 'citizen',
          storageKey: key,
          contentType: processed.contentType,
          sizeBytes: processed.data.length,
          width: processed.width,
          height: processed.height,
        });
        // Fișierul se scrie înainte de confirmarea tranzacției: dacă scrierea eșuează,
        // sesizarea nu se salvează deloc (nu rămân sesizări cu poze lipsă).
        await this.storage.put(key, processed.data);
      }

      return { reportId, code, email, createdAt: new Date(), registration };
    });

    const trackingToken = makeTrackingToken(created.reportId, this.config.trackingKey);
    // După salvare: emailul de confirmare (o eroare la email nu anulează sesizarea).
    await this.notifier.send(
      { institutionId: inst.institutionId, reportId: created.reportId, kind: 'report_received' },
      reportReceivedMessage({
        to: created.email,
        code: created.code,
        institution: inst.name,
        product: this.config.productName,
        trackingUrl: trackingUrl(this.config.publicBaseUrl, inst.slug, trackingToken),
        legalDeadline: legalDeadline(created.createdAt),
        registration: formatRegistration(created.registration.number, created.registration.date),
      }),
    );
    return {
      code: created.code,
      status: 'new',
      trackingToken,
      registration: formatRegistration(created.registration.number, created.registration.date),
    };
  }
}

/** Doar ce are nevoie portalul: culorile și versiunea stemei (nu cheia internă a fișierului). */
export function publicBranding(b: Record<string, unknown> | null) {
  const branding = (b ?? {}) as {
    actionColor?: string;
    actionHoverColor?: string;
    logo?: { version: number; width: number; height: number };
  };
  return {
    actionColor: branding.actionColor,
    actionHoverColor: branding.actionHoverColor,
    logo: branding.logo
      ? { version: branding.logo.version, width: branding.logo.width, height: branding.logo.height }
      : null,
  };
}

export function validMap(m: Partial<MapCenter> | null): MapCenter | null {
  if (!m || typeof m.lat !== 'number' || typeof m.lng !== 'number') return null;
  return { lat: m.lat, lng: m.lng, zoom: typeof m.zoom === 'number' ? m.zoom : 14 };
}
