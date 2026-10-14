import { schema, type Tx } from '@sesizo/db';

export interface AuditEntry {
  institutionId: string;
  actorUserId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  metadata?: Record<string, unknown>;
  ipAddress?: string | null;
}

/** Scrie în jurnalul de audit, în aceeași tranzacție cu acțiunea (ambele reușesc sau niciuna). */
export async function writeAudit(tx: Tx, entry: AuditEntry): Promise<void> {
  await tx.insert(schema.auditLog).values({
    institutionId: entry.institutionId,
    actorUserId: entry.actorUserId ?? null,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId ?? null,
    metadata: entry.metadata ?? {},
    ipAddress: entry.ipAddress ?? null,
  });
}
