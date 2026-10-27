import type { Tx } from '@sesizo/db';
import { sql } from 'drizzle-orm';

/**
 * „Cum stați față de alții”: indicatorii unei instituții (ultimele 90 de zile) și comparația cu
 * pragurile anonime ale platformei. Comparația apare doar de la MIN_INSTITUTIONS instituții, ca
 * din „media” să nu se poată deduce cifrele altei instituții.
 */
export const MIN_INSTITUTIONS = 3;
export const BENCHMARK_METRICS = ['avgDays', 'onTimeRate', 'satisfactionRate'] as const;
export type BenchmarkMetric = (typeof BENCHMARK_METRICS)[number];
/** Pentru timpul de rezolvare, mai puțin e mai bine. */
export const LOWER_IS_BETTER: Record<BenchmarkMetric, boolean> = {
  avgDays: true,
  onTimeRate: false,
  satisfactionRate: false,
};

export type Metrics = Record<BenchmarkMetric, number | null>;

/** Indicatorii unei instituții (contextul instituției trebuie să fie deja setat). */
export async function institutionMetrics(tx: Tx, institutionId: string): Promise<Metrics> {
  const [m] = await tx.execute<{
    avg_days: number | null;
    resolved: number;
    on_time: number;
    satisfied: number;
    answers: number;
  }>(sql`
    WITH fr AS (
      SELECT report_id, min(created_at) AS resolved_at FROM report_status_history
      WHERE institution_id = ${institutionId} AND to_status = 'resolved' GROUP BY report_id
    )
    SELECT
      round((avg(extract(epoch FROM fr.resolved_at - r.created_at) / 86400))::numeric, 1)::float AS avg_days,
      count(*)::int AS resolved,
      count(*) FILTER (WHERE fr.resolved_at <= r.due_at)::int AS on_time,
      (SELECT count(*)::int FROM reports s WHERE s.institution_id = ${institutionId}
        AND s.citizen_feedback = 'satisfied' AND s.citizen_feedback_at > now() - interval '90 days') AS satisfied,
      (SELECT count(*)::int FROM reports s WHERE s.institution_id = ${institutionId}
        AND s.citizen_feedback IS NOT NULL AND s.citizen_feedback_at > now() - interval '90 days') AS answers
    FROM reports r JOIN fr ON fr.report_id = r.id
    WHERE r.institution_id = ${institutionId} AND fr.resolved_at > now() - interval '90 days'
  `);
  const pct = (a: number, b: number) => (b === 0 ? null : Math.round((a / b) * 1000) / 10);
  return {
    avgDays: m?.avg_days ?? null,
    onTimeRate: pct(m?.on_time ?? 0, m?.resolved ?? 0),
    satisfactionRate: pct(m?.satisfied ?? 0, m?.answers ?? 0),
  };
}

/** Cuantila q (0–1) dintr-o listă de valori, cu interpolare liniară. */
export function quantile(values: number[], q: number): number {
  const v = [...values].sort((a, b) => a - b);
  if (v.length === 0) return NaN;
  const pos = (v.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return Math.round((v[lo]! + (v[hi]! - v[lo]!) * (pos - lo)) * 10) / 10;
}

export interface Benchmark {
  institutions: number;
  mean: number;
  p25: number;
  p50: number;
  p75: number;
}

export function summarize(values: number[]): Benchmark {
  return {
    institutions: values.length,
    mean: Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10,
    p25: quantile(values, 0.25),
    p50: quantile(values, 0.5),
    p75: quantile(values, 0.75),
  };
}

/**
 * Unde se află valoarea instituției: în cele mai bune 25%, peste mediană, sub mediană sau în
 * ultimele 25% (ținând cont că la timp, mai puțin e mai bine).
 */
export function position(
  metric: BenchmarkMetric,
  value: number,
  b: Benchmark,
): 'top' | 'aboveMedian' | 'belowMedian' | 'bottom' {
  const better = (a: number, c: number) => (LOWER_IS_BETTER[metric] ? a <= c : a >= c);
  const bestQuarter = LOWER_IS_BETTER[metric] ? b.p25 : b.p75;
  const worstQuarter = LOWER_IS_BETTER[metric] ? b.p75 : b.p25;
  if (better(value, bestQuarter)) return 'top';
  if (better(value, b.p50)) return 'aboveMedian';
  if (better(value, worstQuarter)) return 'belowMedian';
  return 'bottom';
}
