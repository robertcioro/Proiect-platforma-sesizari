import { randomUUID } from 'node:crypto';
import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { formatRegistration } from '@sesizo/shared';
import { schema, withTenant, type Db } from '@sesizo/db';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { AppConfig } from '../config.js';
import { reportConfirmMessage, reportReceivedMessage } from '../mail/emails.js';
import { Notifier } from '../mail/notifier.js';
import { CONFIG, DB, STORAGE } from '../tokens.js';
import { EmailVerificationService } from './email-verification.service.js';
import { CONFIRM_LINK_HOURS, confirmUrl, makeConfirmToken } from './confirm-link.js';
import { legalDeadline, makeTrackingToken, trackingUrl } from './tracking.js';
import { storageKey, type FileStorage } from '../storage/storage.js';
import { InvalidPhotoError, processPhoto, type ProcessedPhoto } from './photo.js';
import { readFeatures } from '../features/features.service.js';
import { PulseService } from '../platform/pulse.service.js';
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
  /**
   * Emailul: fie deja confirmat cu cod (token), fie scris direct, cu verificarea anti-spam;
   * în al doilea caz sesizarea e „neconfirmată” până la clicul din emailul de confirmare.
   */
  emailToken?: string | undefined;
  email?: string | undefined;
  altcha?: string | undefined;
}

export interface CreatedReport {
  code: string;
  status: 'new';
  trackingToken: string;
  /** Doar după confirmarea emailului (altfel null). */
  registration: string | null;
  confirmed: boolean;
}

@Injectable()
export class PublicService {
  constructor(
    private readonly pulse: PulseService,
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
    const { cats, features } = await withTenant(this.db, inst.institutionId, async (tx) => ({
      cats: await tx
        .select({ id: categories.id, name: categories.name, examples: categories.examples })
        .from(categories)
        .where(and(eq(categories.institutionId, inst.institutionId), eq(categories.isActive, true)))
        .orderBy(asc(categories.position), asc(categories.name)),
      features: await readFeatures(tx, inst.institutionId),
    }));
    return {
      slug: inst.slug,
      name: inst.name,
      branding: publicBranding(inst.branding),
      map: inst.map,
      // Pentru pagina „Date personale” (informații publice, puse de primărie).
      privacy: inst.privacy,
      categories: cats,
      // Ce vede cetățeanul (portalul ascunde funcțiile oprite; serverul le refuză oricum).
      features: {
        publicMap: features.publicMap,
        supporters: features.supporters,
        myReports: features.myReports,
      },
    };
  }

  async createReport(
    slug: string,
    input: NewReportInput,
    photo: Buffer | undefined,
  ): Promise<CreatedReport> {
    const inst = await this.findInstitution(slug);
    // Fără cod: verificarea anti-spam se face aici (cu cod, s-a făcut la trimiterea codului).
    if (!input.emailToken) await this.verification.requireHuman(input.altcha);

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
      let email: string;
      if (input.emailToken) {
        // Emailul verificat cu cod (token de unică folosință) + limita de sesizări pe zi.
        email = await this.verification.consume(tx, inst.institutionId, input.emailToken);
      } else {
        email = input.email!.trim().toLowerCase();
        await this.verification.checkDailyReports(tx, inst.institutionId, email);
      }
      const confirmed = Boolean(input.emailToken);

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
      // Numărul de înregistrare oficial: doar pentru emailurile confirmate (altfel la confirmare),
      // ca sesizările false să nu consume numere din registrul instituției.
      const registration =
        confirmed && (await readFeatures(tx, inst.institutionId)).registry
          ? await nextRegistration(tx, inst.institutionId)
          : null;
      await tx.insert(reports).values({
        id: reportId,
        institutionId: inst.institutionId,
        code,
        categoryId: category.id,
        description: input.description ?? null,
        location: { x: input.lng, y: input.lat },
        reporterEmail: email,
        // Confirmat cu cod: chiar momentul primirii (același „now()” ca data trimiterii).
        emailConfirmedAt: confirmed ? sql`now()` : null,
        addressText: input.address ?? null,
        registrationNumber: registration?.number ?? null,
        registrationDate: registration?.date ?? null,
        // Termenul curge de la înregistrare; pentru neconfirmate se recalculează la confirmare.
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

      return { reportId, code, email, createdAt: new Date(), registration, confirmed };
    });

    const trackingToken = makeTrackingToken(created.reportId, this.config.trackingKey);
    const registration = created.registration
      ? formatRegistration(created.registration.number, created.registration.date)
      : null;
    // După salvare: emailul (o eroare la email nu anulează sesizarea).
    if (created.confirmed) {
      await this.sendReceived(inst, created.reportId, created.code, created.email, registration);
    } else {
      const token = makeConfirmToken(
        { kind: 'report', institutionId: inst.institutionId, reportId: created.reportId },
        this.config.confirmKey,
      );
      await this.notifier.send(
        { institutionId: inst.institutionId, reportId: created.reportId, kind: 'report_confirm' },
        reportConfirmMessage({
          to: created.email,
          code: created.code,
          institution: inst.name,
          product: this.config.productName,
          confirmUrl: confirmUrl(this.config.publicBaseUrl, inst.slug, token),
          hours: CONFIRM_LINK_HOURS,
        }),
      );
    }
    return {
      code: created.code,
      status: 'new',
      trackingToken,
      registration,
      confirmed: created.confirmed,
    };
  }

  /** „Sesizarea a fost primită”, cu numărul de înregistrare (la trimitere sau la confirmare). */
  async sendReceived(
    inst: Pick<PublicInstitution, 'institutionId' | 'slug' | 'name'>,
    reportId: string,
    code: string,
    email: string,
    registration: string | null,
  ): Promise<void> {
    // Tabloul platformei: sesizarea (confirmată) apare în „pulsul” în timp real.
    this.pulse.report(inst.institutionId, reportId, 'received');
    const trackingToken = makeTrackingToken(reportId, this.config.trackingKey);
    await this.notifier.send(
      { institutionId: inst.institutionId, reportId, kind: 'report_received' },
      reportReceivedMessage({
        to: email,
        code,
        institution: inst.name,
        product: this.config.productName,
        trackingUrl: trackingUrl(this.config.publicBaseUrl, inst.slug, trackingToken),
        legalDeadline: legalDeadline(new Date()),
        registration,
      }),
    );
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
