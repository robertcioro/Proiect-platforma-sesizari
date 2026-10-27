import { Controller, Get, Query, Sse, type MessageEvent } from '@nestjs/common';
import { interval, map, merge, type Observable } from 'rxjs';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types.js';
import { CurrentAuth, Roles } from '../auth/decorators.js';
import { requirePlatform } from './platform-common.js';
import { PlatformStatsService, type InstitutionStats } from './platform-stats.service.js';
import { PulseService } from './pulse.service.js';
import { SystemHealthService } from './system-health.service.js';

const PeriodQuery = z.object({ period: z.enum(['today', 'month', 'year']).default('month') });

/** Pragurile pentru „De verificat”. */
const OVERDUE_ALERT = 10;
const INACTIVE_DAYS = 14;
const DRAFT_STALE_DAYS = 3;

export type AlertKey = 'noAdmin' | 'manyOverdue' | 'inactive' | 'emailsFailed' | 'draftStalled';

/**
 * Tabloul de bord al platformei (doar proprietarul ei): cifre pe toată platforma, oameni pe
 * roluri, instituții cu scorul de sănătate, semnale de alarmă și „pulsul” în timp real.
 */
@Roles('super_admin')
@Controller('platform')
export class PlatformDashboardController {
  constructor(
    private readonly stats: PlatformStatsService,
    private readonly pulse: PulseService,
    private readonly health: SystemHealthService,
  ) {}

  /**
   * Sănătatea tehnică: emailuri, stocare, erori ale serverului, lucrările automate.
   * Copia de siguranță se verifică la găzduire (nu e încă configurată: null).
   */
  @Get('system')
  async system(@CurrentAuth() auth: AuthContext) {
    requirePlatform(auth);
    const counts = await this.stats.system();
    return {
      emails: { sent24h: counts.sent, failed24h: counts.failed, retrying: counts.retrying },
      storage: { photos: counts.photos, photoBytes: counts.photoBytes, dbBytes: counts.dbBytes },
      ...this.health.snapshot(),
      backup: null,
    };
  }

  @Get('dashboard')
  async dashboard(
    @CurrentAuth() auth: AuthContext,
    @Query({ schema: PeriodQuery }) q: z.infer<typeof PeriodQuery>,
  ) {
    requirePlatform(auth);
    const s = await this.stats.collect(q.period);
    const live = s.institutions.filter((i) => i.state !== 'draft');
    const sum = (f: (i: InstitutionStats) => number) => live.reduce((n, i) => n + f(i), 0);
    const withAvg = live.filter((i) => i.avgDays !== null);
    const resolvedWeight = withAvg.reduce((n, i) => n + Math.max(1, i.resolved), 0);
    const roles = (['admin', 'operator', 'field_worker'] as const).map((role) => ({
      role,
      active: sum((i) => i.users[role].active),
      pending: sum((i) => i.users[role].pending),
    }));
    return {
      period: s.period,
      totals: {
        received: sum((i) => i.received),
        receivedPrev: sum((i) => i.receivedPrev),
        resolved: sum((i) => i.resolved),
        resolvedPrev: sum((i) => i.resolvedPrev),
        total: sum((i) => i.total),
        open: sum((i) => i.open),
        overdue: sum((i) => i.overdue),
        // Media timpilor de rezolvare, ponderată cu numărul de rezolvări.
        avgDays: withAvg.length
          ? Math.round(
              (withAvg.reduce((n, i) => n + i.avgDays! * Math.max(1, i.resolved), 0) /
                resolvedWeight) *
                10,
            ) / 10
          : null,
        satisfied: sum((i) => i.satisfied),
        unsatisfied: sum((i) => i.unsatisfied),
      },
      roles,
      usersTotal: roles.reduce((n, r) => n + r.active + r.pending, 0),
      institutionCounts: {
        active: s.institutions.filter((i) => i.state === 'active').length,
        draft: s.institutions.filter((i) => i.state === 'draft').length,
        suspended: s.institutions.filter((i) => i.state === 'suspended').length,
      },
      months: s.months,
      alerts: alerts(s.institutions),
      institutions: s.institutions.map((i) => ({
        id: i.id,
        slug: i.slug,
        name: i.name,
        state: i.state,
        onboardingStep: i.onboardingStep,
        map: i.map,
        received: i.received,
        resolved: i.resolved,
        open: i.open,
        overdue: i.overdue,
        avgDays: i.avgDays,
        users: i.users.admin.active + i.users.operator.active + i.users.field_worker.active,
        resolvedShare: i.received ? Math.round((i.resolved / i.received) * 100) : null,
        health: i.health,
        scoreWeekAgo: i.scoreWeekAgo,
      })),
      recent: s.recent,
    };
  }

  /** „Pulsul platformei”: evenimente în timp real (plus un semn de viață la 25 de secunde). */
  @Sse('pulse')
  pulseStream(@CurrentAuth() auth: AuthContext): Observable<MessageEvent> {
    requirePlatform(auth);
    return merge(
      this.pulse.events$.pipe(map((e) => ({ type: 'pulse', data: e }) as MessageEvent)),
      interval(25_000).pipe(map(() => ({ type: 'ping', data: '' }) as MessageEvent)),
    );
  }
}

function alerts(list: InstitutionStats[]) {
  const out: Array<{ key: AlertKey; institutionId: string; institution: string; value: number }> =
    [];
  for (const i of list) {
    if (i.state === 'draft') {
      const days = Math.floor((Date.now() - Date.parse(i.updatedAt)) / 86_400_000);
      if (days >= DRAFT_STALE_DAYS) {
        out.push({ key: 'draftStalled', institutionId: i.id, institution: i.name, value: days });
      }
      continue;
    }
    if (i.state !== 'active') continue;
    if (i.users.admin.active === 0) {
      out.push({
        key: 'noAdmin',
        institutionId: i.id,
        institution: i.name,
        value: i.users.admin.pending,
      });
    }
    if (i.overdue >= OVERDUE_ALERT) {
      out.push({ key: 'manyOverdue', institutionId: i.id, institution: i.name, value: i.overdue });
    }
    if (i.daysSinceLogin === null || i.daysSinceLogin >= INACTIVE_DAYS) {
      out.push({
        key: 'inactive',
        institutionId: i.id,
        institution: i.name,
        value: i.daysSinceLogin ?? -1,
      });
    }
    if (i.emailsFailed24h > 0) {
      out.push({
        key: 'emailsFailed',
        institutionId: i.id,
        institution: i.name,
        value: i.emailsFailed24h,
      });
    }
  }
  return out;
}
