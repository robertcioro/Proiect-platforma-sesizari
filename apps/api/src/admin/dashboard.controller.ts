import { BadRequestException, Controller, Get, Inject, Query, Req, Res } from '@nestjs/common';
import { schema, withTenant, type Db, type Tx } from '@sesizo/db';
import { REPORT_CHANNELS, type ReportChannel } from '@sesizo/shared';
import { sql } from 'drizzle-orm';
import type { Response } from 'express';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import type { AuthContext, AuthedRequest } from '../auth/auth.types.js';
import { CurrentAuth, Roles } from '../auth/decorators.js';
import { validMap, type MapCenter } from '../public/public.service.js';
import { romaniaNow } from '../jobs/deadlines.service.js';
import { CONFIG, DB, STORAGE } from '../tokens.js';
import type { AppConfig } from '../config.js';
import type { FileStorage } from '../storage/storage.js';
import { loadBranding } from './branding.controller.js';
import { monthlyPdf } from './monthly-report.js';
import {
  BENCHMARK_METRICS,
  institutionMetrics,
  LOWER_IS_BETTER,
  MIN_INSTITUTIONS,
  position,
} from '../benchmarks.js';
import { RequiresFeature } from '../features/feature.guard.js';

const PeriodQuery = z.object({
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
});

const MonthQuery = z.object({
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .optional(),
});

const MAX_DAYS = 366;

/** Perioada unei luni (YYYY-MM): de la 1 până la ultima zi (sau azi, pentru luna curentă). */
function monthPeriod(month: string, today: string): Period {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const to = `${month}-${String(last).padStart(2, '0')}`;
  return { from: `${month}-01`, to: to > today ? today : to };
}

function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}
const CLOSED = sql`('resolved','rejected','redirected','closed')`;

interface Period {
  from: string;
  to: string;
}

/** Perioada în zilele României: implicit ultimele 30 de zile, inclusiv azi. */
function resolvePeriod(q: z.infer<typeof PeriodQuery>): Period {
  const today = romaniaNow().day;
  const to = q.to ?? today;
  const from =
    q.from ?? new Date(Date.parse(`${to}T12:00:00Z`) - 29 * 86_400_000).toISOString().slice(0, 10);
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
  if (days < 1 || days > MAX_DAYS) {
    throw new BadRequestException({
      code: 'invalid_period',
      message: 'Perioada trebuie să fie între 1 și 366 de zile.',
    });
  }
  return { from, to };
}

// Limitele perioadei ca momente exacte (început de zi în România, inclusiv ora de vară/iarnă).
const start = (p: Period) => sql`((${p.from}::date)::timestamp AT TIME ZONE 'Europe/Bucharest')`;
const end = (p: Period) => sql`(((${p.to}::date) + 1)::timestamp AT TIME ZONE 'Europe/Bucharest')`;

/** Prima rezolvare a fiecărei sesizări (o redeschidere nu schimbă momentul primei rezolvări). */
const firstResolved = (institutionId: string) => sql`
  SELECT report_id, min(created_at) AS resolved_at
  FROM report_status_history
  WHERE to_status = 'resolved' AND institution_id = ${institutionId}
  GROUP BY report_id`;

/** Dashboard și export pentru conducere: doar adminul. */
@RequiresFeature('dashboard')
@Roles('admin')
@Controller('admin')
export class DashboardController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(STORAGE) private readonly storage: FileStorage,
  ) {}

  @Get('dashboard')
  dashboard(
    @CurrentAuth() auth: AuthContext,
    @Query({ schema: PeriodQuery }) q: z.infer<typeof PeriodQuery>,
  ) {
    const period = resolvePeriod(q);
    return withTenant(this.db, auth.institutionId, async (tx) => ({
      period,
      totals: await this.totals(tx, auth.institutionId, period),
      daily: await this.daily(tx, auth.institutionId, period),
      byCategory: await this.byCategory(tx, auth.institutionId, period),
      byDepartment: await this.byDepartment(tx, auth.institutionId, period),
      byChannel: await this.byChannel(tx, auth.institutionId, period),
      heatmap: await this.heatmap(tx, auth.institutionId, period),
      map: await this.mapCenter(tx, auth.institutionId),
      benchmark: await this.benchmark(tx, auth.institutionId),
      complaints: await this.complaints(tx, auth.institutionId, period),
    }));
  }

  /**
   * „Cum stați față de alții”: indicatorii instituției (90 de zile) și pragurile anonime ale
   * platformei. Fără nume de instituții; fără comparație sub MIN_INSTITUTIONS.
   */
  private async benchmark(tx: Tx, inst: string) {
    const own = await institutionMetrics(tx, inst);
    const rows = await tx.select().from(schema.platformBenchmarks);
    const byMetric = new Map(rows.map((r) => [r.metric, r]));
    return {
      minInstitutions: MIN_INSTITUTIONS,
      metrics: BENCHMARK_METRICS.map((metric) => {
        const b = byMetric.get(metric);
        const value = own[metric];
        return {
          metric,
          value,
          lowerIsBetter: LOWER_IS_BETTER[metric],
          platform: b ? { institutions: b.institutions, p25: b.p25, p50: b.p50, p75: b.p75 } : null,
          position: b && value !== null ? position(metric, value, b) : null,
        };
      }),
    };
  }

  private async totals(tx: Tx, inst: string, p: Period) {
    const [row] = await tx.execute<{
      received: number;
      resolved: number;
      resolved_of_received: number;
      on_time: number;
      avg_days: number | null;
      rejected_or_redirected: number;
      open_now: number;
      overdue_now: number;
      satisfied: number;
      unsatisfied: number;
    }>(sql`
      WITH fr AS (${firstResolved(inst)})
      SELECT
        count(*) FILTER (WHERE r.created_at >= ${start(p)} AND r.created_at < ${end(p)})::int AS received,
        count(*) FILTER (WHERE fr.resolved_at >= ${start(p)} AND fr.resolved_at < ${end(p)})::int AS resolved,
        count(*) FILTER (WHERE r.created_at >= ${start(p)} AND r.created_at < ${end(p)} AND fr.resolved_at IS NOT NULL)::int AS resolved_of_received,
        count(*) FILTER (WHERE fr.resolved_at >= ${start(p)} AND fr.resolved_at < ${end(p)} AND fr.resolved_at <= r.due_at)::int AS on_time,
        round((avg(extract(epoch FROM fr.resolved_at - r.created_at) / 86400)
          FILTER (WHERE fr.resolved_at >= ${start(p)} AND fr.resolved_at < ${end(p)}))::numeric, 1)::float AS avg_days,
        count(*) FILTER (WHERE r.created_at >= ${start(p)} AND r.created_at < ${end(p)}
          AND EXISTS (SELECT 1 FROM report_status_history h WHERE h.report_id = r.id AND h.to_status IN ('rejected','redirected')))::int AS rejected_or_redirected,
        count(*) FILTER (WHERE r.status NOT IN ${CLOSED})::int AS open_now,
        count(*) FILTER (WHERE r.status NOT IN ${CLOSED} AND r.due_at < now())::int AS overdue_now,
        count(*) FILTER (WHERE r.citizen_feedback = 'satisfied' AND r.citizen_feedback_at >= ${start(p)} AND r.citizen_feedback_at < ${end(p)})::int AS satisfied,
        count(*) FILTER (WHERE r.citizen_feedback = 'unsatisfied' AND r.citizen_feedback_at >= ${start(p)} AND r.citizen_feedback_at < ${end(p)})::int AS unsatisfied
      FROM reports r
      LEFT JOIN fr ON fr.report_id = r.id
      WHERE r.institution_id = ${inst}
    `);
    const t = row!;
    const pct = (a: number, b: number) => (b === 0 ? null : Math.round((a / b) * 1000) / 10);
    return {
      received: t.received,
      resolved: t.resolved,
      resolutionRate: pct(t.resolved_of_received, t.received),
      onTimeRate: pct(t.on_time, t.resolved),
      avgResolutionDays: t.avg_days,
      rejectedOrRedirected: t.rejected_or_redirected,
      openNow: t.open_now,
      overdueNow: t.overdue_now,
      satisfied: t.satisfied,
      unsatisfied: t.unsatisfied,
    };
  }

  private async daily(tx: Tx, inst: string, p: Period) {
    const rows = await tx.execute<{ day: string; received: number; resolved: number }>(sql`
      WITH days AS (
        SELECT generate_series(${p.from}::date, ${p.to}::date, interval '1 day')::date AS day
      ),
      fr AS (${firstResolved(inst)}),
      rec AS (
        SELECT (created_at AT TIME ZONE 'Europe/Bucharest')::date AS day, count(*)::int AS n
        FROM reports WHERE institution_id = ${inst} AND created_at >= ${start(p)} AND created_at < ${end(p)}
        GROUP BY 1
      ),
      res AS (
        SELECT (resolved_at AT TIME ZONE 'Europe/Bucharest')::date AS day, count(*)::int AS n
        FROM fr WHERE resolved_at >= ${start(p)} AND resolved_at < ${end(p)}
        GROUP BY 1
      )
      SELECT to_char(d.day, 'YYYY-MM-DD') AS day, coalesce(rec.n, 0) AS received, coalesce(res.n, 0) AS resolved
      FROM days d LEFT JOIN rec ON rec.day = d.day LEFT JOIN res ON res.day = d.day
      ORDER BY d.day
    `);
    return [...rows];
  }

  private async byCategory(tx: Tx, inst: string, p: Period) {
    const rows = await tx.execute<{
      name: string;
      received: number;
      resolved: number;
      avg_days: number | null;
      overdue_now: number;
      satisfied: number;
      unsatisfied: number;
    }>(sql`
      WITH fr AS (${firstResolved(inst)})
      SELECT c.name,
        count(r.id) FILTER (WHERE r.created_at >= ${start(p)} AND r.created_at < ${end(p)})::int AS received,
        count(r.id) FILTER (WHERE fr.resolved_at >= ${start(p)} AND fr.resolved_at < ${end(p)})::int AS resolved,
        round((avg(extract(epoch FROM fr.resolved_at - r.created_at) / 86400)
          FILTER (WHERE fr.resolved_at >= ${start(p)} AND fr.resolved_at < ${end(p)}))::numeric, 1)::float AS avg_days,
        count(r.id) FILTER (WHERE r.status NOT IN ${CLOSED} AND r.due_at < now())::int AS overdue_now,
        count(r.id) FILTER (WHERE r.citizen_feedback = 'satisfied'
          AND r.citizen_feedback_at >= ${start(p)} AND r.citizen_feedback_at < ${end(p)})::int AS satisfied,
        count(r.id) FILTER (WHERE r.citizen_feedback = 'unsatisfied'
          AND r.citizen_feedback_at >= ${start(p)} AND r.citizen_feedback_at < ${end(p)})::int AS unsatisfied
      FROM categories c
      LEFT JOIN reports r ON r.category_id = c.id AND r.institution_id = ${inst}
      LEFT JOIN fr ON fr.report_id = r.id
      WHERE c.institution_id = ${inst}
      GROUP BY c.id, c.name, c.position
      ORDER BY received DESC, c.position
    `);
    return rows.map((r) => ({
      name: r.name,
      received: r.received,
      resolved: r.resolved,
      avgResolutionDays: r.avg_days,
      overdueNow: r.overdue_now,
      satisfied: r.satisfied,
      unsatisfied: r.unsatisfied,
    }));
  }

  /**
   * „Ce spun cetățenii nemulțumiți”: ultimele sesizări redeschise de cetățeni în perioadă, cu
   * comentariul lor (dacă au lăsat unul și nu a fost șters la cererea lor).
   */
  private async complaints(tx: Tx, inst: string, p: Period) {
    const rows = await tx.execute<{
      id: string;
      code: string;
      category: string;
      at: Date;
      comment: string | null;
    }>(sql`
      SELECT r.id, r.code, c.name AS category, r.citizen_feedback_at AS at,
        (SELECT n.text FROM report_notes n
          WHERE n.report_id = r.id AND n.institution_id = r.institution_id AND n.author_user_id IS NULL
          ORDER BY n.created_at DESC LIMIT 1) AS comment
      FROM reports r JOIN categories c ON c.id = r.category_id
      WHERE r.institution_id = ${inst} AND r.citizen_feedback = 'unsatisfied'
        AND r.citizen_feedback_at >= ${start(p)} AND r.citizen_feedback_at < ${end(p)}
      ORDER BY r.citizen_feedback_at DESC
      LIMIT 5
    `);
    return rows.map((r) => ({ ...r, at: new Date(r.at).toISOString() }));
  }

  /** Pe ce cale au venit sesizările din perioadă (portal, telefon, ghișeu, hârtie, email). */
  private async byChannel(tx: Tx, inst: string, p: Period) {
    const rows = await tx.execute<{ channel: ReportChannel; received: number }>(sql`
      SELECT r.channel, count(*)::int AS received
      FROM reports r
      WHERE r.institution_id = ${inst}
        AND r.created_at >= ${start(p)} AND r.created_at < ${end(p)}
      GROUP BY r.channel
    `);
    const n = new Map(rows.map((r) => [r.channel, r.received]));
    return REPORT_CHANNELS.map((channel) => ({ channel, received: n.get(channel) ?? 0 }));
  }

  private async byDepartment(tx: Tx, inst: string, p: Period) {
    const rows = await tx.execute<{
      name: string;
      assigned: number;
      resolved: number;
      avg_days: number | null;
      open_now: number;
      overdue_now: number;
    }>(sql`
      WITH fr AS (${firstResolved(inst)})
      SELECT d.name,
        count(r.id) FILTER (WHERE r.created_at >= ${start(p)} AND r.created_at < ${end(p)})::int AS assigned,
        count(r.id) FILTER (WHERE fr.resolved_at >= ${start(p)} AND fr.resolved_at < ${end(p)})::int AS resolved,
        round((avg(extract(epoch FROM fr.resolved_at - r.created_at) / 86400)
          FILTER (WHERE fr.resolved_at >= ${start(p)} AND fr.resolved_at < ${end(p)}))::numeric, 1)::float AS avg_days,
        count(r.id) FILTER (WHERE r.status NOT IN ${CLOSED})::int AS open_now,
        count(r.id) FILTER (WHERE r.status NOT IN ${CLOSED} AND r.due_at < now())::int AS overdue_now
      FROM departments d
      LEFT JOIN reports r ON r.department_id = d.id AND r.institution_id = ${inst}
      LEFT JOIN fr ON fr.report_id = r.id
      WHERE d.institution_id = ${inst}
      GROUP BY d.id, d.name
      ORDER BY open_now DESC, d.name
    `);
    return rows.map((r) => ({
      name: r.name,
      assigned: r.assigned,
      resolved: r.resolved,
      avgResolutionDays: r.avg_days,
      openNow: r.open_now,
      overdueNow: r.overdue_now,
    }));
  }

  /** Centrul hărții primăriei (din setări), pentru harta fără puncte. */
  private async mapCenter(tx: Tx, inst: string) {
    const [row] = await tx.execute<{ map: unknown }>(
      sql`SELECT settings->'map' AS map FROM institutions WHERE id = ${inst}`,
    );
    return validMap((row?.map ?? null) as Partial<MapCenter> | null);
  }

  /** Zonele cu cele mai multe sesizări: puncte grupate într-o rețea de ~200 m. */
  private async heatmap(tx: Tx, inst: string, p: Period) {
    const rows = await tx.execute<{ lat: number; lng: number; count: number }>(sql`
      SELECT ST_Y(cell)::float AS lat, ST_X(cell)::float AS lng, n::int AS count
      FROM (
        SELECT ST_SnapToGrid(location, 0.0025, 0.0018) AS cell, count(*) AS n
        FROM reports
        WHERE institution_id = ${inst} AND created_at >= ${start(p)} AND created_at < ${end(p)}
        GROUP BY 1
      ) g
      ORDER BY n DESC
      LIMIT 500
    `);
    return [...rows];
  }

  /**
   * Export pentru Excel (CSV, „;”, UTF-8 cu BOM pentru diacritice).
   * Fără datele de contact ale cetățenilor (minimizarea datelor). Exportul se notează în jurnal.
   */
  /**
   * Raportul lunar pentru primar (PDF dintr-un clic): luna aleasă (implicit luna trecută),
   * comparată cu luna dinainte. Doar cifre, cu stema instituției.
   */
  @Get('reports/monthly.pdf')
  async monthlyReport(
    @CurrentAuth() auth: AuthContext,
    @Query({ schema: MonthQuery }) q: z.infer<typeof MonthQuery>,
    @Req() req: AuthedRequest,
    @Res() res: Response,
  ) {
    const today = romaniaNow().day;
    const current = today.slice(0, 7);
    const month = q.month ?? shiftMonth(current, -1);
    if (month > current) {
      throw new BadRequestException({
        code: 'invalid_period',
        message: 'Luna nu poate fi în viitor.',
      });
    }
    const period = monthPeriod(month, today);
    const previous = monthPeriod(shiftMonth(month, -1), today);
    const data = await withTenant(this.db, auth.institutionId, async (tx) => {
      const [inst] = await tx
        .select({ name: schema.institutions.name })
        .from(schema.institutions)
        .where(sql`${schema.institutions.id} = ${auth.institutionId}`);
      const branding = await loadBranding(tx, auth.institutionId);
      const result = {
        institution: inst!.name,
        logoKey: branding.logo?.key ?? null,
        color: branding.actionColor ?? null,
        totals: await this.totals(tx, auth.institutionId, period),
        previous: await this.totals(tx, auth.institutionId, previous),
        daily: await this.daily(tx, auth.institutionId, period),
        byCategory: await this.byCategory(tx, auth.institutionId, period),
        byDepartment: await this.byDepartment(tx, auth.institutionId, period),
      };
      await writeAudit(tx, {
        institutionId: auth.institutionId,
        actorUserId: auth.userId,
        action: 'report.monthly_exported',
        entityType: 'report',
        entityId: null,
        metadata: { month },
        ipAddress: req.ip ?? null,
      });
      return result;
    });
    const logo = data.logoKey ? await this.storage.get(data.logoKey).catch(() => null) : null;
    const monthLabel = new Intl.DateTimeFormat('ro-RO', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(`${month}-01T12:00:00Z`));
    const pdf = await monthlyPdf({
      institution: data.institution,
      product: this.config.productName,
      monthLabel,
      logo,
      color: data.color,
      totals: data.totals,
      previous: data.previous,
      daily: data.daily,
      byCategory: data.byCategory,
      byDepartment: data.byDepartment,
      generatedAt: new Date(),
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="raport-lunar-${month}.pdf"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(pdf);
  }

  @Get('reports.csv')
  async exportCsv(
    @CurrentAuth() auth: AuthContext,
    @Query({ schema: PeriodQuery }) q: z.infer<typeof PeriodQuery>,
    @Req() req: AuthedRequest,
    @Res() res: Response,
  ) {
    const period = resolvePeriod(q);
    const rows = await withTenant(this.db, auth.institutionId, async (tx) => {
      const data = await tx.execute<Record<string, string | number | null>>(sql`
        WITH fr AS (${firstResolved(auth.institutionId)})
        SELECT r.code,
          CASE WHEN r.registration_number IS NOT NULL
            THEN 'Nr. ' || r.registration_number || ' / ' || to_char(r.registration_date, 'DD.MM.YYYY') END AS registration,
          to_char(r.created_at AT TIME ZONE 'Europe/Bucharest', 'YYYY-MM-DD HH24:MI') AS created,
          r.channel,
          r.status::text AS status,
          c.name AS category,
          d.name AS department,
          u.name AS assignee,
          r.address_text AS address,
          round(ST_Y(r.location)::numeric, 6)::text AS lat,
          round(ST_X(r.location)::numeric, 6)::text AS lng,
          to_char(r.due_at AT TIME ZONE 'Europe/Bucharest', 'YYYY-MM-DD HH24:MI') AS due,
          to_char(fr.resolved_at AT TIME ZONE 'Europe/Bucharest', 'YYYY-MM-DD HH24:MI') AS resolved,
          CASE WHEN fr.resolved_at IS NOT NULL THEN (fr.resolved_at <= r.due_at)::text END AS on_time,
          r.title,
          r.description,
          r.citizen_feedback::text AS feedback
        FROM reports r
        JOIN categories c ON c.id = r.category_id
        LEFT JOIN departments d ON d.id = r.department_id
        LEFT JOIN users u ON u.id = r.assignee_id
        LEFT JOIN fr ON fr.report_id = r.id
        WHERE r.institution_id = ${auth.institutionId}
          AND r.created_at >= ${start(period)} AND r.created_at < ${end(period)}
        ORDER BY r.created_at
      `);
      await writeAudit(tx, {
        institutionId: auth.institutionId,
        actorUserId: auth.userId,
        action: 'report.exported',
        entityType: 'report',
        entityId: null,
        metadata: { from: period.from, to: period.to, rows: data.length },
        ipAddress: req.ip ?? null,
      });
      return [...data];
    });

    const STATUS: Record<string, string> = {
      new: 'Nouă',
      validated: 'Validată',
      assigned: 'Alocată',
      in_progress: 'În lucru',
      resolved: 'Rezolvată',
      rejected: 'Respinsă',
      redirected: 'Redirecționată',
      closed: 'Închisă',
    };
    const CHANNEL: Record<string, string> = {
      online: 'Portal',
      phone: 'Telefon',
      counter: 'Ghișeu',
      paper: 'Hârtie',
      email: 'Email',
    };
    const header = [
      'Număr',
      'Nr. înregistrare',
      'Primită',
      'Cale',
      'Status',
      'Categorie',
      'Departament',
      'Responsabil',
      'Adresă sau reper',
      'Latitudine',
      'Longitudine',
      'Termen',
      'Rezolvată la',
      'La termen',
      'Titlu',
      'Descriere',
      'Părerea cetățeanului',
    ];
    const lines = rows.map((r) =>
      [
        r.code,
        r.registration,
        r.created,
        CHANNEL[String(r.channel)] ?? r.channel,
        STATUS[String(r.status)] ?? r.status,
        r.category,
        r.department,
        r.assignee,
        r.address,
        r.lat,
        r.lng,
        r.due,
        r.resolved,
        r.on_time === null ? '' : r.on_time === 'true' ? 'da' : 'nu',
        r.title,
        r.description,
        r.feedback === 'satisfied' ? 'mulțumit' : r.feedback === 'unsatisfied' ? 'nemulțumit' : '',
      ]
        .map(csvCell)
        .join(';'),
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="sesizari_${period.from}_${period.to}.csv"`,
    );
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(`\uFEFF${[header.map(csvCell).join(';'), ...lines].join('\r\n')}\r\n`);
  }
}

/**
 * O celulă CSV: între ghilimele, cu ghilimelele dublate. Textele care încep cu = + - @
 * primesc un apostrof, ca Excel să nu le execute ca formule (protecție „CSV injection”).
 */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let s = String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}
