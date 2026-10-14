import { schema, type Tx } from '@sesizo/db';
import { sql } from 'drizzle-orm';

const { reportCounters } = schema;

/** Anul curent în România (o sesizare trimisă pe 31 decembrie la 23:30 aparține acelui an). */
export function currentYearInRomania(now = new Date()): number {
  return Number(
    new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Bucharest', year: 'numeric' }).format(now),
  );
}

export function formatReportCode(year: number, n: number): string {
  return `SZ-${year}-${String(n).padStart(6, '0')}`;
}

/**
 * Următorul număr de sesizare al instituției, de ex. „SZ-2026-000124”.
 * Atomic: două sesizări trimise în aceeași clipă nu pot primi același număr.
 */
export async function nextReportCode(tx: Tx, institutionId: string): Promise<string> {
  const year = currentYearInRomania();
  const [row] = await tx
    .insert(reportCounters)
    .values({ institutionId, year, lastNumber: 1 })
    .onConflictDoUpdate({
      target: [reportCounters.institutionId, reportCounters.year],
      set: { lastNumber: sql`${reportCounters.lastNumber} + 1` },
    })
    .returning({ n: reportCounters.lastNumber });
  return formatReportCode(year, row!.n);
}
