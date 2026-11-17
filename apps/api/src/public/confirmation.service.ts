import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { schema, withTenant, type Db } from '@sesizo/db';
import { formatRegistration } from '@sesizo/shared';
import { and, eq } from 'drizzle-orm';
import type { AppConfig } from '../config.js';
import { supportConfirmedMessage } from '../mail/emails.js';
import { CitizenAuthService } from '../citizen/citizen-auth.service.js';
import { FeaturesService } from '../features/features.service.js';
import { Notifier } from '../mail/notifier.js';
import { CONFIG, DB } from '../tokens.js';
import { parseConfirmToken } from './confirm-link.js';
import { PublicService, type PublicInstitution } from './public.service.js';
import { registerReport } from './report-code.js';
import { makeTrackingToken, trackingUrl, type TrackingViewer } from './tracking.js';

const { reports, reportSupporters, categories } = schema;

const EXPIRED = {
  code: 'link_expired',
  message: 'Linkul de confirmare nu mai este valabil.',
};
const OPEN_STATUSES = ['new', 'validated', 'assigned', 'in_progress'];

export interface ConfirmationResult {
  kind: 'report' | 'support';
  code: string;
  trackingToken: string;
  viewer: TrackingViewer;
  /** Numărul de înregistrare (sesizarea autorului), dacă îl are. */
  registration: string | null;
  /** Linkul fusese deja folosit (ex. al doilea clic): nimic nou. */
  alreadyConfirmed: boolean;
  /** „Mă afectează și pe mine” apăsat de chiar autorul sesizării: nu devine susținător. */
  ownReport: boolean;
}

/**
 * Clicul pe „Confirmă” din email.
 * - Sesizare nouă: emailul devine confirmat, sesizarea primește numărul de înregistrare, iar
 *   termenul legal pornește acum; urmează emailul obișnuit „a fost primită”.
 * - Susținere: adresa devine susținător (și primește de acum noutățile despre sesizare).
 * Repetarea clicului nu schimbă nimic (același rezultat).
 */
@Injectable()
export class ConfirmationService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly publicService: PublicService,
    private readonly notifier: Notifier,
    private readonly features: FeaturesService,
    private readonly citizens: CitizenAuthService,
  ) {}

  async confirm(inst: PublicInstitution, token: string): Promise<ConfirmationResult> {
    const target = parseConfirmToken(token, this.config.confirmKey);
    // Un link al altei instituții nu confirmă nimic aici.
    if (!target || target.institutionId !== inst.institutionId) {
      throw new NotFoundException(EXPIRED);
    }
    // Susținerea oprită de platformă între timp: linkul nu mai face nimic.
    if (target.kind === 'support') await this.features.require(inst.institutionId, 'supporters');
    const email = target.kind === 'support' ? target.email : null;

    const outcome = await withTenant(this.db, inst.institutionId, async (tx) => {
      const [r] = await tx
        .select({
          id: reports.id,
          code: reports.code,
          status: reports.status,
          duplicateOf: reports.duplicateOf,
          reporterEmail: reports.reporterEmail,
          emailConfirmedAt: reports.emailConfirmedAt,
          personalDataRemovedAt: reports.personalDataRemovedAt,
          title: reports.title,
          category: categories.name,
        })
        .from(reports)
        .innerJoin(categories, eq(categories.id, reports.categoryId))
        .where(and(eq(reports.id, target.reportId), eq(reports.institutionId, inst.institutionId)))
        .for('update', { of: reports });
      if (!r) throw new NotFoundException(EXPIRED);

      // Autorul (prin linkul sesizării sau susținând chiar sesizarea lui): confirmă sesizarea.
      const isReporter =
        target.kind === 'report' || (r.reporterEmail !== null && r.reporterEmail === email);
      if (isReporter) {
        if (r.emailConfirmedAt === null && r.personalDataRemovedAt !== null) {
          // Respinsă automat (neconfirmată la timp): datele au fost deja șterse.
          throw new ConflictException({
            code: 'report_cancelled',
            message: 'Sesizarea a fost anulată, pentru că emailul nu a fost confirmat la timp.',
          });
        }
        const alreadyConfirmed = r.emailConfirmedAt !== null;
        if (!alreadyConfirmed) {
          await tx
            .update(reports)
            .set({ emailConfirmedAt: new Date() })
            .where(and(eq(reports.id, r.id), eq(reports.institutionId, inst.institutionId)));
        }
        // Respinsă de operator înainte de confirmare: rămâne fără număr de înregistrare.
        const rejectedBefore = r.status === 'rejected' && !alreadyConfirmed;
        const registered = rejectedBefore
          ? null
          : await registerReport(tx, inst.institutionId, r.id);
        return {
          kind: target.kind,
          r,
          viewer: 'reporter' as const,
          alreadyConfirmed,
          registration: registered ? formatRegistration(registered.number, registered.date) : null,
          sendReceived: !alreadyConfirmed && !rejectedBefore,
        };
      }

      if (!OPEN_STATUSES.includes(r.status) || r.duplicateOf) {
        throw new ConflictException({
          code: 'support_closed',
          message: 'Sesizarea a fost deja rezolvată sau închisă și nu mai poate fi susținută.',
        });
      }
      const inserted = await tx
        .insert(reportSupporters)
        .values({ institutionId: inst.institutionId, reportId: r.id, email: email! })
        .onConflictDoNothing()
        .returning({ id: reportSupporters.id });
      return {
        kind: target.kind,
        r,
        viewer: 'supporter' as const,
        alreadyConfirmed: inserted.length === 0,
        registration: null,
        sendReceived: false,
      };
    });

    const { r, viewer } = outcome;
    // Adresa are cont de cetățean: sesizarea (sau susținerea) apare și în cont.
    const confirmedEmail = viewer === 'supporter' ? email : r.reporterEmail;
    if (confirmedEmail) this.citizens.linkByEmail(confirmedEmail);
    const trackingToken = makeTrackingToken(r.id, this.config.trackingKey, viewer);
    // Emailul cu linkul permanent de urmărire (doar la prima confirmare).
    if (outcome.sendReceived && r.reporterEmail) {
      await this.publicService.sendReceived(
        inst,
        r.id,
        r.code,
        r.reporterEmail,
        outcome.registration,
      );
    } else if (viewer === 'supporter' && !outcome.alreadyConfirmed) {
      await this.notifier.send(
        { institutionId: inst.institutionId, reportId: r.id, kind: 'support_confirmed' },
        supportConfirmedMessage({
          to: email!,
          code: r.code,
          title: r.title ?? r.category,
          institution: inst.name,
          product: this.config.productName,
          trackingUrl: trackingUrl(this.config.publicBaseUrl, inst.slug, trackingToken),
        }),
      );
    }
    return {
      kind: outcome.kind,
      code: r.code,
      trackingToken,
      viewer,
      registration: outcome.registration,
      alreadyConfirmed: outcome.alreadyConfirmed,
      ownReport: outcome.kind === 'support' && viewer === 'reporter',
    };
  }
}
