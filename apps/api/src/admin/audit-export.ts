import { schema, type Tx } from '@sesizo/db';
import { and, asc, desc, eq, gte, isNotNull, lt, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';

const { auditLog, users } = schema;

/** Cel mult atâtea rânduri într-un export (peste: se alege o perioadă mai scurtă). */
export const AUDIT_EXPORT_MAX_ROWS = 50_000;

export const AuditExportBody = z.object({
  action: z.string().trim().max(60).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
});
export type AuditExportFilter = z.infer<typeof AuditExportBody>;

/**
 * Jurnalul unei instituții pentru un control: rândurile filtrate (cele mai vechi primele), plus
 * verificarea lanțului de amprente și amprenta ultimului rând, ca fișierul să poată fi comparat
 * ulterior cu platforma. Contextul tranzacției trebuie să fie deja instituția respectivă.
 */
export async function collectAuditExport(tx: Tx, institutionId: string, f: AuditExportFilter) {
  const conditions: SQL[] = [eq(auditLog.institutionId, institutionId)];
  if (f.action) conditions.push(eq(auditLog.action, f.action));
  // Zilele sunt ale României (inclusiv ora de vară/iarnă).
  if (f.from) {
    conditions.push(
      gte(auditLog.createdAt, sql`(${f.from}::date)::timestamp AT TIME ZONE 'Europe/Bucharest'`),
    );
  }
  if (f.to) {
    conditions.push(
      lt(auditLog.createdAt, sql`((${f.to}::date + 1))::timestamp AT TIME ZONE 'Europe/Bucharest'`),
    );
  }
  const rows = await tx
    .select({
      id: auditLog.id,
      createdAt: auditLog.createdAt,
      action: auditLog.action,
      entityType: auditLog.entityType,
      entityId: auditLog.entityId,
      actorName: users.name,
      actorEmail: users.email,
      metadata: auditLog.metadata,
      ipAddress: auditLog.ipAddress,
      rowHash: auditLog.rowHash,
    })
    .from(auditLog)
    .leftJoin(users, eq(users.id, auditLog.actorUserId))
    .where(and(...conditions))
    .orderBy(asc(auditLog.createdAt), asc(auditLog.id))
    .limit(AUDIT_EXPORT_MAX_ROWS + 1);

  const [chain] = await tx.execute<{ checked: string; broken_id: string | null }>(
    sql`select checked, broken_id from audit_verify_chain()`,
  );
  const brokenId = chain?.broken_id ?? null;
  let brokenAt: Date | null = null;
  if (brokenId) {
    const [b] = await tx
      .select({ createdAt: auditLog.createdAt })
      .from(auditLog)
      .where(and(eq(auditLog.id, Number(brokenId)), eq(auditLog.institutionId, institutionId)));
    brokenAt = b?.createdAt ?? null;
  }
  const [last] = await tx
    .select({ rowHash: auditLog.rowHash })
    .from(auditLog)
    .where(and(eq(auditLog.institutionId, institutionId), isNotNull(auditLog.chainSeq)))
    .orderBy(desc(auditLog.chainSeq))
    .limit(1);

  return {
    rows: rows.slice(0, AUDIT_EXPORT_MAX_ROWS),
    truncated: rows.length > AUDIT_EXPORT_MAX_ROWS,
    integrity: { checked: Number(chain?.checked ?? 0), intact: brokenId === null, brokenAt },
    lastHash: last?.rowHash ?? null,
  };
}
