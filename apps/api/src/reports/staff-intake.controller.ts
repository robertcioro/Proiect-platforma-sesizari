import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { schema, withTenant, type Db } from '@sesizo/db';
import {
  formatRegistration,
  isInRomania,
  REPORT_LIMITS,
  STAFF_REPORT_CHANNELS,
} from '@sesizo/shared';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import { CurrentAuth, Roles } from '../auth/decorators.js';
import type { AuthContext } from '../auth/auth.types.js';
import { InvalidPhotoError, processPhoto, type ProcessedPhoto } from '../public/photo.js';
import { PublicService } from '../public/public.service.js';
import { nextReportCode, registerReport } from '../public/report-code.js';
import { legalDeadline, makeTrackingToken, trackingUrl } from '../public/tracking.js';
import { storageKey, type FileStorage } from '../storage/storage.js';
import type { AppConfig } from '../config.js';
import { PulseService } from '../platform/pulse.service.js';
import { CONFIG, DB, STORAGE } from '../tokens.js';

const { reports, categories, attachments, reportStatusHistory, institutions } = schema;

const emptyToUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);

/**
 * Telefonul, cum îl scrie funcționarul („0721 234 567”, „+40 721-234-567”), adus la forma
 * păstrată în bază: doar cifre, cu „+” la început dacă e cazul. Null dacă nu e un număr valid.
 */
export function normalizePhone(raw: string): string | null {
  const compact = raw.trim().replace(/[\s.()-]/g, '');
  return /^\+?[0-9]{6,15}$/.test(compact) ? compact : null;
}

const NewStaffReportBody = z
  .object({
    channel: z.enum(STAFF_REPORT_CHANNELS),
    categoryId: z.uuid(),
    lat: z.coerce.number().min(-90).max(90),
    lng: z.coerce.number().min(-180).max(180),
    description: z.preprocess(
      emptyToUndefined,
      z.string().trim().max(REPORT_LIMITS.descriptionMaxLength).optional(),
    ),
    address: z.preprocess(emptyToUndefined, z.string().trim().max(200).optional()),
    // Datele de contact ale cetățeanului: toate opționale (poate suna și cineva anonim).
    name: z.preprocess(emptyToUndefined, z.string().trim().max(100).optional()),
    phone: z.preprocess(emptyToUndefined, z.string().trim().max(30).optional()),
    email: z.preprocess(emptyToUndefined, z.email().max(254).optional()),
  })
  .refine((b) => isInRomania(b.lat, b.lng), {
    message: 'Locația trebuie să fie în România.',
    path: ['lat'],
  });

/**
 * Sesizări primite de funcționar (telefon, ghișeu, hârtie, email) și introduse în panou.
 * Sunt înregistrate pe loc (număr și termen), fără confirmarea emailului; dacă cetățeanul a dat
 * un email, primește „Sesizarea a fost înregistrată”, cu linkul de urmărire.
 */
@Roles('operator', 'admin')
@Controller('reports')
export class StaffIntakeController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(STORAGE) private readonly storage: FileStorage,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly publicService: PublicService,
    private readonly pulse: PulseService,
  ) {}

  @Post()
  @UseInterceptors(
    FileInterceptor('photo', {
      // În memorie, ca la portal: fișierul se verifică înainte de a fi scris.
      limits: { fileSize: REPORT_LIMITS.photoMaxBytes, files: 1, fields: 12, fieldSize: 10_000 },
    }),
  )
  async create(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: NewStaffReportBody }) body: z.infer<typeof NewStaffReportBody>,
    @UploadedFile() photo: { buffer: Buffer } | undefined,
  ) {
    const phone = body.phone ? normalizePhone(body.phone) : null;
    if (body.phone && !phone) {
      throw new BadRequestException({
        code: 'invalid_phone',
        message: 'Numărul de telefon nu pare corect.',
      });
    }
    // Poza (sau scanarea hârtiei) se prelucrează înainte de tranzacție, ca la portal.
    let processed: ProcessedPhoto | undefined;
    if (photo) {
      try {
        processed = await processPhoto(photo.buffer);
      } catch (e) {
        if (e instanceof InvalidPhotoError) {
          throw new BadRequestException({ code: 'invalid_photo', message: e.message });
        }
        throw e;
      }
    }
    const email = body.email?.trim().toLowerCase() ?? null;

    const created = await withTenant(this.db, auth.institutionId, async (tx) => {
      const [category] = await tx
        .select({ id: categories.id, slaHours: categories.slaHours })
        .from(categories)
        .where(
          and(
            eq(categories.id, body.categoryId),
            eq(categories.institutionId, auth.institutionId),
            eq(categories.isActive, true),
          ),
        );
      if (!category) {
        throw new BadRequestException({
          code: 'invalid_category',
          message: 'Categoria nu există la această primărie.',
        });
      }
      const [inst] = await tx
        .select({ slug: institutions.slug, name: institutions.name })
        .from(institutions)
        .where(eq(institutions.id, auth.institutionId));

      const reportId = randomUUID();
      const code = await nextReportCode(tx, auth.institutionId);
      const now = new Date();
      await tx.insert(reports).values({
        id: reportId,
        institutionId: auth.institutionId,
        code,
        categoryId: category.id,
        description: body.description ?? null,
        location: { x: body.lng, y: body.lat },
        reporterEmail: email,
        reporterName: body.name ?? null,
        reporterPhone: phone,
        addressText: body.address ?? null,
        channel: body.channel,
        createdByUserId: auth.userId,
        // Înregistrată pe loc: nu așteaptă confirmarea emailului (și nu se respinge automat).
        emailConfirmedAt: now,
        dueAt: new Date(now.getTime() + category.slaHours * 3_600_000),
      });
      await tx.insert(reportStatusHistory).values({
        institutionId: auth.institutionId,
        reportId,
        fromStatus: null,
        toStatus: 'new',
        actorUserId: auth.userId,
      });
      if (processed) {
        const fileId = randomUUID();
        const key = storageKey(auth.institutionId, reportId, fileId);
        await tx.insert(attachments).values({
          id: fileId,
          institutionId: auth.institutionId,
          reportId,
          kind: 'citizen',
          storageKey: key,
          contentType: processed.contentType,
          sizeBytes: processed.data.length,
          width: processed.width,
          height: processed.height,
        });
        await this.storage.put(key, processed.data);
      }
      const registered = await registerReport(tx, auth.institutionId, reportId);
      // Jurnal: cine a introdus-o și pe ce cale; fără datele cetățeanului.
      await writeAudit(tx, {
        institutionId: auth.institutionId,
        actorUserId: auth.userId,
        action: 'report.created_by_staff',
        entityType: 'report',
        entityId: reportId,
        metadata: {
          code,
          channel: body.channel,
          withEmail: email !== null,
          withPhone: phone !== null,
          withName: Boolean(body.name),
        },
      });
      return {
        reportId,
        code,
        inst: { institutionId: auth.institutionId, slug: inst!.slug, name: inst!.name },
        registration: registered ? formatRegistration(registered.number, registered.date) : null,
      };
    });

    // După salvare: emailul „înregistrată” (dacă avem adresă; anunță și pulsul platformei).
    if (email) {
      await this.publicService.sendReceived(
        created.inst,
        created.reportId,
        created.code,
        email,
        created.registration,
      );
    } else {
      this.pulse.report(auth.institutionId, created.reportId, 'received');
    }
    return {
      id: created.reportId,
      code: created.code,
      registration: created.registration,
      trackingToken: makeTrackingToken(created.reportId, this.config.trackingKey),
    };
  }

  /**
   * Dovada de înregistrare (de tipărit la ghișeu): numărul, data, termenul legal și linkul de
   * urmărire. Doar pentru sesizările introduse de funcționar: linkul unei sesizări din portal
   * rămâne doar al cetățeanului (cu el se pot adăuga detalii în numele lui).
   */
  @Get(':id/receipt')
  receipt(@CurrentAuth() auth: AuthContext, @Param('id', { schema: z.uuid() }) id: string) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      const [r] = await tx
        .select({
          code: reports.code,
          channel: reports.channel,
          registrationNumber: reports.registrationNumber,
          registrationDate: reports.registrationDate,
          createdAt: reports.createdAt,
          address: reports.addressText,
          category: categories.name,
          institution: institutions.name,
          slug: institutions.slug,
        })
        .from(reports)
        .innerJoin(categories, eq(categories.id, reports.categoryId))
        .innerJoin(institutions, eq(institutions.id, reports.institutionId))
        .where(and(eq(reports.id, id), eq(reports.institutionId, auth.institutionId)));
      if (!r || r.channel === 'online') {
        throw new NotFoundException({ code: 'not_found', message: 'Sesizarea nu există.' });
      }
      return {
        code: r.code,
        channel: r.channel,
        registration:
          r.registrationNumber && r.registrationDate
            ? formatRegistration(r.registrationNumber, r.registrationDate)
            : null,
        createdAt: r.createdAt,
        legalDueAt: legalDeadline(r.createdAt),
        category: r.category,
        address: r.address,
        institution: r.institution,
        trackingUrl: trackingUrl(
          this.config.publicBaseUrl,
          r.slug,
          makeTrackingToken(id, this.config.trackingKey),
        ),
      };
    });
  }
}
