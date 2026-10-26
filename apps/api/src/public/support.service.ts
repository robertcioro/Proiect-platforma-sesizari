import {
  ConflictException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { schema, withTenant, type Db, type Tx } from '@sesizo/db';
import type { ReportStatus } from '@sesizo/shared';
import { and, count, eq, gt, sql } from 'drizzle-orm';
import type { AppConfig } from '../config.js';
import {
  supportConfirmMessage,
  supportConfirmedMessage,
  trackingLinkMessage,
} from '../mail/emails.js';
import { Notifier } from '../mail/notifier.js';
import { CONFIG, DB } from '../tokens.js';
import { EmailVerificationService } from './email-verification.service.js';
import type { PublicInstitution } from './public.service.js';
import { CONFIRM_LINK_HOURS, confirmUrl, makeConfirmToken } from './confirm-link.js';
import { makeTrackingToken, trackingUrl } from './tracking.js';

const { reports, reportSupporters, categories, notifications } = schema;

/** Cât de aproape și cât de recentă trebuie să fie o sesizare ca să fie propusă ca „aceeași”. */
export const NEARBY_RADIUS_M = 50;
export const NEARBY_MAX_AGE_DAYS = 60;
const OPEN = sql`('new','validated','assigned','in_progress')`;

export interface NearbyReport {
  code: string;
  title: string;
  status: ReportStatus;
  /** Distanța, rotunjită la 5 m (nu dăm coordonatele exacte). */
  distanceM: number;
  createdAt: string;
  supporters: number;
}

@Injectable()
export class SupportService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly verification: EmailVerificationService,
    private readonly notifier: Notifier,
  ) {}

  /**
   * Sesizări deschise din aceeași categorie, la cel mult 50 m, din ultimele 60 de zile.
   * Doar informații sigure de arătat oricui: fără poze, fără textul cetățeanului, fără adresa scrisă de el.
   */
  async nearby(
    inst: PublicInstitution,
    lat: number,
    lng: number,
    categoryId: string,
  ): Promise<NearbyReport[]> {
    const rows = await withTenant(this.db, inst.institutionId, (tx) =>
      tx.execute<{
        code: string;
        title: string | null;
        category: string;
        status: ReportStatus;
        distance: number;
        created_at: Date;
        supporters: number;
      }>(sql`
        WITH p AS (SELECT ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326) AS pt)
        SELECT r.code, r.title, c.name AS category, r.status,
          ST_Distance(r.location::geography, p.pt::geography)::float AS distance,
          r.created_at,
          (SELECT count(*)::int FROM report_supporters s
            WHERE s.report_id = r.id AND s.institution_id = r.institution_id) AS supporters
        FROM reports r, p, categories c
        WHERE r.institution_id = ${inst.institutionId}
          AND c.id = r.category_id AND c.institution_id = r.institution_id
          AND r.category_id = ${categoryId}
          AND r.status IN ${OPEN}
          AND r.duplicate_of IS NULL
          -- O sesizare încă neconfirmată (poate fi falsă) nu e propusă altor cetățeni.
          AND (r.email_confirmed_at IS NOT NULL OR r.status <> 'new')
          AND r.created_at > now() - make_interval(days => ${NEARBY_MAX_AGE_DAYS})
          -- Întâi filtrul rapid pe index (dreptunghi), apoi distanța exactă în metri.
          AND r.location && ST_Expand(p.pt, 0.001)
          AND ST_DWithin(r.location::geography, p.pt::geography, ${NEARBY_RADIUS_M})
        ORDER BY distance
        LIMIT 3
      `),
    );
    return rows.map((r) => ({
      code: r.code,
      title: r.title ?? r.category,
      status: r.status,
      distanceM: Math.round(r.distance / 5) * 5,
      createdAt: new Date(r.created_at).toISOString(),
      supporters: r.supporters,
    }));
  }

  /**
   * „E aceeași problemă”, fără cod: trimitem pe email linkul „Confirmă susținerea”.
   * Susținătorul se adaugă (și se numără) abia după clic (vezi ConfirmationService).
   */
  async requestSupport(inst: PublicInstitution, code: string, rawEmail: string): Promise<void> {
    const email = rawEmail.trim().toLowerCase();
    const r = await withTenant(this.db, inst.institutionId, async (tx) => {
      const [sent] = await tx
        .select({ n: count() })
        .from(notifications)
        .where(
          and(
            eq(notifications.institutionId, inst.institutionId),
            eq(notifications.kind, 'support_confirm'),
            sql`lower(${notifications.recipient}) = ${email}`,
            gt(notifications.createdAt, sql`now() - interval '1 day'`),
          ),
        );
      if ((sent?.n ?? 0) >= this.config.emailVerificationsPerDay) {
        throw new HttpException(
          {
            code: 'daily_limit',
            message: 'Prea multe cereri azi pentru această adresă. Încearcă mâine.',
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      return this.findOpen(tx, inst.institutionId, code);
    });
    const token = makeConfirmToken(
      { kind: 'support', institutionId: inst.institutionId, reportId: r.id, email },
      this.config.confirmKey,
    );
    await this.notifier.send(
      { institutionId: inst.institutionId, reportId: r.id, kind: 'support_confirm' },
      supportConfirmMessage({
        to: email,
        code: r.code,
        title: r.title ?? r.category,
        institution: inst.name,
        product: this.config.productName,
        confirmUrl: confirmUrl(this.config.publicBaseUrl, inst.slug, token),
        hours: CONFIRM_LINK_HOURS,
      }),
    );
  }

  /** O sesizare care mai poate fi susținută (deschisă, neunită cu alta), sau eroare clară. */
  private async findOpen(tx: Tx, institutionId: string, code: string) {
    const [r] = await tx
      .select({
        id: reports.id,
        code: reports.code,
        status: reports.status,
        duplicateOf: reports.duplicateOf,
        reporterEmail: reports.reporterEmail,
        title: reports.title,
        category: categories.name,
      })
      .from(reports)
      .innerJoin(categories, eq(categories.id, reports.categoryId))
      .where(and(eq(reports.institutionId, institutionId), eq(reports.code, code.toUpperCase())));
    if (!r) {
      throw new NotFoundException({
        code: 'not_found',
        message: 'Sesizarea nu a fost găsită.',
      });
    }
    if (!['new', 'validated', 'assigned', 'in_progress'].includes(r.status) || r.duplicateOf) {
      throw new ConflictException({
        code: 'support_closed',
        message: 'Sesizarea a fost deja rezolvată sau închisă și nu mai poate fi susținută.',
      });
    }
    return r;
  }

  /**
   * „E aceeași problemă”: emailul verificat devine susținător (o singură dată per sesizare).
   * Dacă emailul e chiar al autorului, primește linkul lui obișnuit (a dovedit că e al lui).
   */
  async support(
    inst: PublicInstitution,
    code: string,
    emailToken: string,
  ): Promise<{ code: string; trackingToken: string; alreadySupported: boolean }> {
    const result = await withTenant(this.db, inst.institutionId, async (tx) => {
      const email = await this.verification.consume(tx, inst.institutionId, emailToken, 'support');
      const r = await this.findOpen(tx, inst.institutionId, code);
      if (r.reporterEmail === email) {
        return { ...r, email, viewer: 'reporter' as const, isNew: false };
      }
      const inserted = await tx
        .insert(reportSupporters)
        .values({ institutionId: inst.institutionId, reportId: r.id, email })
        .onConflictDoNothing()
        .returning({ id: reportSupporters.id });
      return { ...r, email, viewer: 'supporter' as const, isNew: inserted.length > 0 };
    });

    const trackingToken = makeTrackingToken(result.id, this.config.trackingKey, result.viewer);
    const url = trackingUrl(this.config.publicBaseUrl, inst.slug, trackingToken);
    await this.notifier.send(
      { institutionId: inst.institutionId, reportId: result.id, kind: 'support_confirmed' },
      result.viewer === 'reporter'
        ? trackingLinkMessage({
            to: result.email,
            code: result.code,
            product: this.config.productName,
            trackingUrl: url,
          })
        : supportConfirmedMessage({
            to: result.email,
            code: result.code,
            title: result.title ?? result.category,
            institution: inst.name,
            product: this.config.productName,
            trackingUrl: url,
          }),
    );
    return { code: result.code, trackingToken, alreadySupported: !result.isNew };
  }
}
