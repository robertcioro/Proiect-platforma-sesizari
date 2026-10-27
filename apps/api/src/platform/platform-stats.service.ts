import { Inject, Injectable } from '@nestjs/common';
import { schema, switchTenant, withTenant, type Db, type Tx } from '@sesizo/db';
import { PLATFORM_INSTITUTION_ID, type StaffRole } from '@sesizo/shared';
import { eq, sql } from 'drizzle-orm';
import {
  BENCHMARK_METRICS,
  institutionMetrics,
  MIN_INSTITUTIONS,
  summarize,
  type BenchmarkMetric,
} from '../benchmarks.js';
import { DB } from '../tokens.js';
import { healthScore, type Health } from './health.js';

/** „lastWeek” = săptămâna încheiată (luni–duminică), pentru raportul de luni dimineață. */
export type Period = 'today' | 'month' | 'year' | 'lastWeek';
const MONTHS = 8;
const OPEN = sql`('new','validated','assigned','in_progress')`;
// Fără sesizările neconfirmate (în așteptare sau respinse automat): pot fi false.
const COUNTED = sql`(r.email_confirmed_at IS NOT NULL OR r.status NOT IN ('new','rejected'))`;

export interface InstitutionStats {
  id: string;
  slug: string;
  name: string;
  state: 'active' | 'draft' | 'suspended';
  onboardingStep: number;
  map: { lat: number; lng: number; zoom: number } | null;
  received: number;
  receivedPrev: number;
  resolved: number;
  resolvedPrev: number;
  total: number;
  open: number;
  overdue: number;
  avgDays: number | null;
  satisfied: number;
  unsatisfied: number;
  users: Record<'admin' | 'operator' | 'field_worker', { active: number; pending: number }>;
  lastLoginAt: string | null;
  daysSinceLogin: number | null;
  emailsFailed24h: number;
  updatedAt: string;
  health: Health;
  /** Scorul de acum (cel puțin) 7 zile, din istoric; null = fără istoric încă. */
  scoreWeekAgo: number | null;
}

export interface PulseEvent {
  kind: 'received' | 'resolved';
  institution: string;
  category: string;
  at: string;
  /** Locul, rotunjit (aprox. 100 m): doar pentru hartă. */
  lat: number;
  lng: number;
}

export interface PlatformStats {
  period: Period;
  institutions: InstitutionStats[];
  months: Array<{ day: string; received: number; resolved: number }>;
  recent: PulseEvent[];
}

/**
 * Cifrele platformei (pentru proprietarul ei): fiecare instituție e citită în contextul ei
 * (aceleași reguli de izolare), apoi se adună. Doar numere, nicio dată personală.
 */
@Injectable()
export class PlatformStatsService {
  constructor(@Inject(DB) private readonly db: Db) {}

  collect(period: Period): Promise<PlatformStats> {
    return withTenant(this.db, PLATFORM_INSTITUTION_ID, async (tx) => {
      // Perioada [start, end) și cea dinaintea ei, [prev, start), în ora României.
      const u = unit(period);
      const back = period === 'lastWeek' ? 1 : 0;
      const [bounds] = await tx.execute<{
        start: Date;
        prev: Date;
        end: Date;
        months_from: Date;
      }>(sql`
        WITH n AS (SELECT now() AT TIME ZONE 'Europe/Bucharest' AS local),
        b AS (SELECT date_trunc(${u}, local) - ${`${back} ${u}`}::interval AS s, local FROM n)
        SELECT
          (s AT TIME ZONE 'Europe/Bucharest') AS start,
          ((s - ${`1 ${u}`}::interval) AT TIME ZONE 'Europe/Bucharest') AS prev,
          ((s + ${`1 ${u}`}::interval) AT TIME ZONE 'Europe/Bucharest') AS end,
          ((date_trunc('month', local) - ${`${MONTHS - 1} months`}::interval)
            AT TIME ZONE 'Europe/Bucharest') AS months_from
        FROM b
      `);
      const list = await tx.execute<{
        id: string;
        slug: string;
        name: string;
        suspended_at: Date | null;
        last_login_at: Date | null;
      }>(sql`select id, slug, name, suspended_at, last_login_at from platform_list_institutions()`);

      const institutions: InstitutionStats[] = [];
      const months = new Map<string, { received: number; resolved: number }>();
      const recent: PulseEvent[] = [];
      for (const inst of list) {
        await switchTenant(tx, inst.id);
        const s = await this.one(tx, inst, bounds!.start, bounds!.prev, bounds!.end);
        institutions.push(s);
        for (const m of await this.monthly(tx, inst.id, bounds!.months_from)) {
          const cur = months.get(m.month) ?? { received: 0, resolved: 0 };
          cur.received += m.received;
          cur.resolved += m.resolved;
          months.set(m.month, cur);
        }
        recent.push(...(await this.recentEvents(tx, inst.id, inst.name)));
      }
      await switchTenant(tx, PLATFORM_INSTITUTION_ID);

      return {
        period,
        institutions,
        months: monthKeys(bounds!.months_from).map((day) => ({
          day,
          ...(months.get(day) ?? { received: 0, resolved: 0 }),
        })),
        recent: recent.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 15),
      };
    });
  }

  /** Cifre tehnice pe toată platforma: emailuri (24 de ore), poze stocate, mărimea bazei. */
  system() {
    return withTenant(this.db, PLATFORM_INSTITUTION_ID, async (tx) => {
      const ids = await tx.execute<{ id: string }>(
        sql`select id from platform_list_institutions()`,
      );
      const total = { sent: 0, failed: 0, retrying: 0, photos: 0, photoBytes: 0 };
      for (const { id } of [...ids, { id: PLATFORM_INSTITUTION_ID }]) {
        await switchTenant(tx, id);
        const [n] = await tx.execute<{ sent: number; failed: number; retrying: number }>(sql`
          SELECT
            count(*) FILTER (WHERE status = 'sent')::int AS sent,
            count(*) FILTER (WHERE status = 'failed')::int AS failed,
            count(*) FILTER (WHERE status = 'failed' AND next_attempt_at IS NOT NULL)::int AS retrying
          FROM notifications
          WHERE institution_id = ${id} AND created_at > now() - interval '24 hours'
        `);
        const [a] = await tx.execute<{ n: number; bytes: number }>(sql`
          SELECT count(*)::int AS n, coalesce(sum(size_bytes), 0)::float AS bytes
          FROM attachments WHERE institution_id = ${id}
        `);
        total.sent += n!.sent;
        total.failed += n!.failed;
        total.retrying += n!.retrying;
        total.photos += a!.n;
        total.photoBytes += a!.bytes;
      }
      await switchTenant(tx, PLATFORM_INSTITUTION_ID);
      const [db] = await tx.execute<{ bytes: number }>(
        sql`select pg_database_size(current_database())::float as bytes`,
      );
      return { ...total, dbBytes: db!.bytes };
    });
  }

  /**
   * Pragurile anonime ale platformei („Cum stați față de alții”), din instituțiile active.
   * Sub MIN_INSTITUTIONS, indicatorul nu se salvează (și dispare comparația).
   */
  async benchmarks(): Promise<number> {
    return withTenant(this.db, PLATFORM_INSTITUTION_ID, async (tx) => {
      const list = await tx.execute<{ id: string; suspended_at: Date | null }>(
        sql`select id, suspended_at from platform_list_institutions()`,
      );
      const values: Record<BenchmarkMetric, number[]> = {
        avgDays: [],
        onTimeRate: [],
        satisfactionRate: [],
      };
      for (const i of list) {
        if (i.suspended_at) continue;
        await switchTenant(tx, i.id);
        const [l] = await tx.execute<{ launched: boolean }>(
          sql`select launched_at is not null as launched from institutions where id = ${i.id}`,
        );
        if (!l?.launched) continue;
        const m = await institutionMetrics(tx, i.id);
        for (const k of BENCHMARK_METRICS) if (m[k] !== null) values[k].push(m[k]!);
      }
      await switchTenant(tx, PLATFORM_INSTITUTION_ID);
      let saved = 0;
      for (const k of BENCHMARK_METRICS) {
        if (values[k].length < MIN_INSTITUTIONS) {
          await tx.delete(schema.platformBenchmarks).where(eq(schema.platformBenchmarks.metric, k));
          continue;
        }
        const b = summarize(values[k]);
        await tx
          .insert(schema.platformBenchmarks)
          .values({ metric: k, ...b, computedAt: new Date() })
          .onConflictDoUpdate({
            target: schema.platformBenchmarks.metric,
            set: { ...b, computedAt: new Date() },
          });
        saved += 1;
      }
      return saved;
    });
  }

  /** Scorul de azi al fiecărei instituții, în istoric (o dată pe zi; repetarea doar actualizează). */
  async snapshot(): Promise<number> {
    const { institutions } = await this.collect('month');
    return withTenant(this.db, PLATFORM_INSTITUTION_ID, async (tx) => {
      for (const i of institutions) {
        await switchTenant(tx, i.id);
        await tx.execute(sql`
          INSERT INTO institution_health_daily (institution_id, day, score)
          VALUES (${i.id}, (now() AT TIME ZONE 'Europe/Bucharest')::date, ${i.health.score})
          ON CONFLICT (institution_id, day) DO UPDATE SET score = EXCLUDED.score
        `);
      }
      return institutions.length;
    });
  }

  private async one(
    tx: Tx,
    inst: {
      id: string;
      slug: string;
      name: string;
      suspended_at: Date | null;
      last_login_at: Date | null;
    },
    start: Date,
    prev: Date,
    end: Date,
  ): Promise<InstitutionStats> {
    const [r] = await tx.execute<{
      received: number;
      received_prev: number;
      resolved: number;
      resolved_prev: number;
      total: number;
      open: number;
      overdue: number;
      avg_days: number | null;
      satisfied: number;
      unsatisfied: number;
    }>(sql`
      WITH fr AS (
        SELECT report_id, min(created_at) AS resolved_at FROM report_status_history
        WHERE institution_id = ${inst.id} AND to_status = 'resolved' GROUP BY report_id
      )
      SELECT
        count(*) FILTER (WHERE r.created_at >= ${start} AND r.created_at < ${end})::int AS received,
        count(*) FILTER (WHERE r.created_at >= ${prev} AND r.created_at < ${start})::int AS received_prev,
        count(*) FILTER (WHERE fr.resolved_at >= ${start} AND fr.resolved_at < ${end})::int AS resolved,
        count(*) FILTER (WHERE fr.resolved_at >= ${prev} AND fr.resolved_at < ${start})::int AS resolved_prev,
        count(*)::int AS total,
        count(*) FILTER (WHERE r.status IN ${OPEN})::int AS open,
        count(*) FILTER (WHERE r.status IN ${OPEN} AND r.due_at < now()
          AND NOT (r.email_confirmed_at IS NULL AND r.status = 'new'))::int AS overdue,
        round((avg(extract(epoch FROM fr.resolved_at - r.created_at) / 86400)
          FILTER (WHERE fr.resolved_at > now() - interval '90 days'))::numeric, 1)::float AS avg_days,
        count(*) FILTER (WHERE r.citizen_feedback = 'satisfied'
          AND r.citizen_feedback_at > now() - interval '90 days')::int AS satisfied,
        count(*) FILTER (WHERE r.citizen_feedback = 'unsatisfied'
          AND r.citizen_feedback_at > now() - interval '90 days')::int AS unsatisfied
      FROM reports r LEFT JOIN fr ON fr.report_id = r.id
      WHERE r.institution_id = ${inst.id} AND r.duplicate_of IS NULL AND ${COUNTED}
    `);
    const roles = await tx.execute<{ role: StaffRole; active: number; pending: number }>(sql`
      SELECT role,
        count(*) FILTER (WHERE password_hash IS NOT NULL)::int AS active,
        count(*) FILTER (WHERE password_hash IS NULL)::int AS pending
      FROM users
      WHERE institution_id = ${inst.id} AND is_active AND NOT is_support
      GROUP BY role
    `);
    const [extra] = await tx.execute<{
      launched_at: Date | null;
      updated_at: Date;
      settings: { map?: InstitutionStats['map']; onboarding?: { step?: number } } | null;
      failed: number;
    }>(sql`
      SELECT i.launched_at, i.updated_at, i.settings,
        (SELECT count(*)::int FROM notifications n WHERE n.institution_id = i.id
          AND n.status = 'failed' AND n.created_at > now() - interval '24 hours') AS failed
      FROM institutions i WHERE i.id = ${inst.id}
    `);
    const [week] = await tx.execute<{ score: number }>(sql`
      SELECT score FROM institution_health_daily
      WHERE institution_id = ${inst.id}
        AND day <= ((now() AT TIME ZONE 'Europe/Bucharest')::date - 7)
      ORDER BY day DESC LIMIT 1
    `);
    const users = {
      admin: { active: 0, pending: 0 },
      operator: { active: 0, pending: 0 },
      field_worker: { active: 0, pending: 0 },
    };
    for (const row of roles) {
      if (row.role in users)
        users[row.role as keyof typeof users] = { active: row.active, pending: row.pending };
    }
    const daysSinceLogin = inst.last_login_at
      ? Math.floor((Date.now() - new Date(inst.last_login_at).getTime()) / 86_400_000)
      : null;
    const stats = {
      received: r!.received,
      receivedPrev: r!.received_prev,
      resolved: r!.resolved,
      resolvedPrev: r!.resolved_prev,
      total: r!.total,
      open: r!.open,
      overdue: r!.overdue,
      avgDays: r!.avg_days,
      satisfied: r!.satisfied,
      unsatisfied: r!.unsatisfied,
    };
    return {
      id: inst.id,
      slug: inst.slug,
      name: inst.name,
      state: inst.suspended_at ? 'suspended' : extra!.launched_at ? 'active' : 'draft',
      onboardingStep: extra!.settings?.onboarding?.step ?? 1,
      map: extra!.settings?.map ?? null,
      ...stats,
      users,
      lastLoginAt: inst.last_login_at ? new Date(inst.last_login_at).toISOString() : null,
      daysSinceLogin,
      emailsFailed24h: extra!.failed,
      updatedAt: new Date(extra!.updated_at).toISOString(),
      scoreWeekAgo: week?.score ?? null,
      health: healthScore({
        open: stats.open,
        overdue: stats.overdue,
        avgDays: stats.avgDays,
        daysSinceLogin,
        satisfied: stats.satisfied,
        unsatisfied: stats.unsatisfied,
        activeAdmins: users.admin.active,
      }),
    };
  }

  private async monthly(tx: Tx, id: string, from: Date) {
    return tx.execute<{ month: string; received: number; resolved: number }>(sql`
      WITH r AS (
        SELECT r.created_at FROM reports r
        WHERE r.institution_id = ${id} AND r.duplicate_of IS NULL AND ${COUNTED} AND r.created_at >= ${from}
      ), fr AS (
        SELECT min(created_at) AS resolved_at FROM report_status_history
        WHERE institution_id = ${id} AND to_status = 'resolved' GROUP BY report_id
      ), m AS (
        SELECT to_char(date_trunc('month', created_at AT TIME ZONE 'Europe/Bucharest'), 'YYYY-MM-DD') AS month,
          1 AS received, 0 AS resolved FROM r
        UNION ALL
        SELECT to_char(date_trunc('month', resolved_at AT TIME ZONE 'Europe/Bucharest'), 'YYYY-MM-DD'),
          0, 1 FROM fr WHERE resolved_at >= ${from}
      )
      SELECT month, sum(received)::int AS received, sum(resolved)::int AS resolved
      FROM m GROUP BY month
    `);
  }

  /** Ultimele evenimente (pentru fluxul „pulsul platformei”, înainte de cele în timp real). */
  private async recentEvents(tx: Tx, id: string, institution: string): Promise<PulseEvent[]> {
    const rows = await tx.execute<{
      kind: 'received' | 'resolved';
      category: string;
      at: Date;
      lat: number;
      lng: number;
    }>(sql`
      (SELECT 'received' AS kind, c.name AS category, r.created_at AS at,
          round(ST_Y(r.location)::numeric, 3)::float AS lat, round(ST_X(r.location)::numeric, 3)::float AS lng
        FROM reports r JOIN categories c ON c.id = r.category_id
        WHERE r.institution_id = ${id} AND ${COUNTED}
        ORDER BY r.created_at DESC LIMIT 10)
      UNION ALL
      (SELECT 'resolved', c.name, h.created_at,
          round(ST_Y(r.location)::numeric, 3)::float, round(ST_X(r.location)::numeric, 3)::float
        FROM report_status_history h
        JOIN reports r ON r.id = h.report_id
        JOIN categories c ON c.id = r.category_id
        WHERE h.institution_id = ${id} AND h.to_status = 'resolved'
        ORDER BY h.created_at DESC LIMIT 10)
    `);
    return rows.map((e) => ({
      kind: e.kind,
      institution,
      category: e.category,
      at: new Date(e.at).toISOString(),
      lat: e.lat,
      lng: e.lng,
    }));
  }
}

function unit(p: Period): 'day' | 'week' | 'month' | 'year' {
  return p === 'today' ? 'day' : p === 'lastWeek' ? 'week' : p;
}

/** Primele zile ale ultimelor luni (YYYY-MM-01), de la `from` până la luna curentă. */
function monthKeys(from: Date): string[] {
  const local = new Date(new Date(from).toLocaleString('en-US', { timeZone: 'Europe/Bucharest' }));
  const keys: string[] = [];
  for (let i = 0; i < MONTHS; i++) {
    const d = new Date(local.getFullYear(), local.getMonth() + i, 1);
    keys.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`);
  }
  return keys;
}
