import { Inject, Injectable } from '@nestjs/common';
import { schema, withTenant, type Db } from '@sesizo/db';
import { PLATFORM_INSTITUTION_ID } from '@sesizo/shared';
import { and, eq, isNotNull } from 'drizzle-orm';
import type { AppConfig } from '../config.js';
import { simpleMessage } from '../mail/emails.js';
import { Notifier } from '../mail/notifier.js';
import { CONFIG, DB } from '../tokens.js';
import { PlatformStatsService } from './platform-stats.service.js';
import { weeklyReport } from './weekly-report.js';

/** Ora (în România) de la care pleacă raportul de luni. */
export const WEEKLY_HOUR = 7;
const KIND = 'platform_weekly';

/** Ziua săptămânii și ora în România (luni = 1). */
function bucharest(now: Date) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Bucharest',
    weekday: 'short',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const wd = parts.find((p) => p.type === 'weekday')!.value;
  const hour = Number(parts.find((p) => p.type === 'hour')!.value);
  return { monday: wd === 'Mon', hour };
}

/** Raportul de luni dimineață pentru proprietarii platformei: o dată pe săptămână, după ora 7. */
@Injectable()
export class WeeklyReportService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly stats: PlatformStatsService,
    private readonly notifier: Notifier,
  ) {}

  /** Trimite raportul dacă e luni după ora 7 și nu a plecat deja săptămâna asta. Întoarce câți. */
  async maybeSend(now = new Date()): Promise<number> {
    const { monday, hour } = bucharest(now);
    if (!monday || hour < WEEKLY_HOUR) return 0;
    // Rezervarea săptămânii: un rând (platformă, „week-<ziua de luni>”) în daily_digests.
    // Atomic: chiar cu mai multe servere, raportul pleacă o singură dată.
    const week = `week-${now.toLocaleDateString('sv-SE', { timeZone: 'Europe/Bucharest' })}`;
    const recipients = await withTenant(this.db, PLATFORM_INSTITUTION_ID, async (tx) => {
      const claimed = await tx
        .insert(schema.dailyDigests)
        .values({ institutionId: PLATFORM_INSTITUTION_ID, day: week })
        .onConflictDoNothing()
        .returning({ day: schema.dailyDigests.day });
      if (!claimed.length) return [];
      return tx
        .select({ email: schema.users.email })
        .from(schema.users)
        .where(
          and(
            eq(schema.users.institutionId, PLATFORM_INSTITUTION_ID),
            eq(schema.users.role, 'super_admin'),
            eq(schema.users.isActive, true),
            isNotNull(schema.users.passwordHash),
          ),
        );
    });
    if (!recipients.length) return 0;
    const { institutions } = await this.stats.collect('lastWeek');
    const report = weeklyReport(institutions);
    for (const r of recipients) {
      await this.notifier.send(
        { institutionId: PLATFORM_INSTITUTION_ID, reportId: null, kind: KIND },
        simpleMessage({
          to: r.email,
          subject: report.subject,
          paragraphs: report.paragraphs,
          product: this.config.productName,
          link: { url: `${this.config.staffBaseUrl}/platforma`, label: 'Deschide tabloul de bord' },
        }),
      );
    }
    return recipients.length;
  }
}
