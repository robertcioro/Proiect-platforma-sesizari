import { schema, type Tx } from '@sesizo/db';
import { and, eq, sql } from 'drizzle-orm';
import { readFeatures } from '../features/features.service.js';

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

/** Ziua de azi în România (AAAA-LL-ZZ). */
export function todayInRomania(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Bucharest' }).format(now);
}

/**
 * Următorul număr din registrul de intrare al instituției (pe an), cu data înregistrării.
 * Atomic, ca la codul sesizării.
 */
export async function nextRegistration(
  tx: Tx,
  institutionId: string,
): Promise<{ number: number; date: string }> {
  const year = currentYearInRomania();
  const [row] = await tx
    .insert(schema.registrationCounters)
    .values({ institutionId, year, lastNumber: 1 })
    .onConflictDoUpdate({
      target: [schema.registrationCounters.institutionId, schema.registrationCounters.year],
      set: { lastNumber: sql`${schema.registrationCounters.lastNumber} + 1` },
    })
    .returning({ n: schema.registrationCounters.lastNumber });
  return { number: row!.n, date: todayInRomania() };
}

/**
 * Înregistrează o sesizare primită fără număr (email încă neconfirmat): îi dă numărul din registru
 * și pornește termenul de la acest moment. Fără efect dacă are deja număr. Întoarce numărul.
 */
export async function registerReport(
  tx: Tx,
  institutionId: string,
  reportId: string,
): Promise<{ number: number; date: string; isNew: boolean } | null> {
  const { reports, categories } = schema;
  const [r] = await tx
    .select({
      number: reports.registrationNumber,
      date: reports.registrationDate,
      slaHours: categories.slaHours,
    })
    .from(reports)
    .innerJoin(categories, eq(categories.id, reports.categoryId))
    .where(and(eq(reports.id, reportId), eq(reports.institutionId, institutionId)))
    .for('update', { of: reports });
  if (!r) throw new Error(`Sesizarea ${reportId} nu există.`);
  if (r.number !== null && r.date !== null) return { number: r.number, date: r.date, isNew: false };
  // Instituția fără număr de înregistrare automat (are registratura ei): doar termenul pornește.
  const registration = (await readFeatures(tx, institutionId)).registry
    ? await nextRegistration(tx, institutionId)
    : null;
  await tx
    .update(reports)
    .set({
      ...(registration
        ? { registrationNumber: registration.number, registrationDate: registration.date }
        : {}),
      dueAt: new Date(Date.now() + r.slaHours * 3_600_000),
    })
    .where(and(eq(reports.id, reportId), eq(reports.institutionId, institutionId)));
  return registration ? { ...registration, isNew: true } : null;
}
