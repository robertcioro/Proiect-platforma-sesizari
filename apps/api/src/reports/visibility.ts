import { ConflictException, NotFoundException } from '@nestjs/common';
import { schema, type Tx } from '@sesizo/db';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import type { AuthContext } from '../auth/auth.types.js';

const { reports } = schema;

export const VisibilityBody = z.object({ isPublic: z.boolean() });

/**
 * Poate apărea pe harta publică? Doar dacă operatorul a validat-o: nu e nouă, respinsă,
 * redirecționată sau îmbinată, iar dacă e închisă, a fost rezolvată înainte.
 */
export async function canBePublic(tx: Tx, institutionId: string, reportId: string) {
  const [row] = await tx.execute<{ ok: boolean }>(sql`
    SELECT (r.duplicate_of IS NULL AND (
      r.status IN ('validated','assigned','in_progress','resolved')
      OR (r.status = 'closed' AND EXISTS (
        SELECT 1 FROM report_status_history h
        WHERE h.report_id = r.id AND h.institution_id = r.institution_id AND h.to_status = 'resolved'
      ))
    )) AS ok
    FROM reports r WHERE r.id = ${reportId} AND r.institution_id = ${institutionId}
  `);
  return row?.ok ?? false;
}

/** „Ascunde de pe harta publică” / „Arată pe harta publică” (ex. o problemă într-o curte de școală). */
export async function setVisibility(
  tx: Tx,
  auth: AuthContext,
  reportId: string,
  isPublic: boolean,
  ipAddress: string | null,
): Promise<void> {
  const [r] = await tx
    .select({ isPublic: reports.isPublic })
    .from(reports)
    .where(and(eq(reports.id, reportId), eq(reports.institutionId, auth.institutionId)))
    .for('update');
  if (!r) throw new NotFoundException({ code: 'not_found', message: 'Sesizarea nu există.' });
  if (isPublic && !(await canBePublic(tx, auth.institutionId, reportId))) {
    throw new ConflictException({
      code: 'not_publishable',
      message: 'Pe hartă pot apărea doar sesizările validate (nu cele noi, respinse sau îmbinate).',
    });
  }
  if (r.isPublic === isPublic) return;
  await tx.update(reports).set({ isPublic, updatedAt: new Date() }).where(eq(reports.id, reportId));
  await writeAudit(tx, {
    institutionId: auth.institutionId,
    actorUserId: auth.userId,
    action: isPublic ? 'report.shown_on_map' : 'report.hidden_from_map',
    entityType: 'report',
    entityId: reportId,
    ipAddress,
  });
}
