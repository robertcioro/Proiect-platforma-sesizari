import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { schema, type Tx } from '@sesizo/db';
import { REPORT_STATUSES, type ReportStatus } from '@sesizo/shared';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import type { AuthContext } from '../auth/auth.types.js';

const { reports, reportStatusHistory, reportSupporters } = schema;

/** Raza în care operatorul vede posibilele duplicate (puțin mai mare decât cea a cetățeanului). */
export const DUPLICATE_RADIUS_M = 100;
export const DUPLICATE_MAX_AGE_DAYS = 60;
// Doar sesizările încă deschise pot fi îmbinate (ca duplicat sau ca sesizare principală).
const OPEN: ReportStatus[] = ['new', 'validated', 'assigned', 'in_progress'];

export const MergeBody = z.object({
  /** Sesizarea care rămâne (principala). Cea din adresă se închide ca duplicat. */
  intoId: z.uuid(),
  expectedStatus: z.enum(REPORT_STATUSES),
});
export type MergeInput = z.infer<typeof MergeBody>;

export interface PossibleDuplicate {
  id: string;
  code: string;
  title: string;
  status: ReportStatus;
  distanceM: number;
  createdAt: Date;
  supporters: number;
  hasPhoto: boolean;
}

/** Sesizări deschise din aceeași categorie, la cel mult 100 m, apropiate ca dată (±60 de zile). */
export async function findPossibleDuplicates(
  tx: Tx,
  institutionId: string,
  reportId: string,
): Promise<PossibleDuplicate[]> {
  const rows = await tx.execute<{
    id: string;
    code: string;
    title: string | null;
    description: string | null;
    category: string;
    status: ReportStatus;
    distance: number;
    created_at: Date;
    supporters: number;
    has_photo: boolean;
  }>(sql`
    SELECT o.id, o.code, o.title, o.description, c.name AS category, o.status,
      ST_Distance(o.location::geography, r.location::geography)::float AS distance,
      o.created_at,
      (SELECT count(*)::int FROM report_supporters s
        WHERE s.report_id = o.id AND s.institution_id = o.institution_id) AS supporters,
      EXISTS (SELECT 1 FROM attachments a
        WHERE a.report_id = o.id AND a.institution_id = o.institution_id AND a.kind = 'citizen') AS has_photo
    FROM reports r
    JOIN reports o ON o.institution_id = r.institution_id
      AND o.id <> r.id
      AND o.category_id = r.category_id
    JOIN categories c ON c.id = o.category_id AND c.institution_id = o.institution_id
    WHERE r.id = ${reportId} AND r.institution_id = ${institutionId}
      AND r.duplicate_of IS NULL
      AND r.status IN ('new','validated','assigned','in_progress')
      AND o.duplicate_of IS NULL
      AND o.status IN ('new','validated','assigned','in_progress')
      AND abs(extract(epoch FROM o.created_at - r.created_at)) < ${DUPLICATE_MAX_AGE_DAYS} * 86400
      AND o.location && ST_Expand(r.location, 0.002)
      AND ST_DWithin(o.location::geography, r.location::geography, ${DUPLICATE_RADIUS_M})
    ORDER BY distance, o.created_at
    LIMIT 5
  `);
  return rows.map((o) => ({
    id: o.id,
    code: o.code,
    title: o.title ?? shorten(o.description) ?? o.category,
    status: o.status,
    distanceM: Math.round(o.distance),
    createdAt: new Date(o.created_at),
    supporters: o.supporters,
    hasPhoto: o.has_photo,
  }));
}

function shorten(text: string | null): string | null {
  if (!text) return null;
  const t = text.trim().replace(/\s+/g, ' ');
  return t.length > 80 ? `${t.slice(0, 79)}…` : t;
}

/**
 * Îmbină o sesizare (duplicatul) în alta (principala), în tranzacția dată:
 * - duplicatul se închide și trimite la principală (duplicate_of);
 * - autorul și susținătorii duplicatului devin susținători ai principalei (o dată per email);
 * - totul în istoric și în jurnalul de audit.
 */
export async function mergeReports(
  tx: Tx,
  auth: AuthContext,
  duplicateId: string,
  input: MergeInput,
  ipAddress: string | null,
): Promise<{ from: ReportStatus; mainCode: string; duplicateCode: string }> {
  if (duplicateId === input.intoId) {
    throw new BadRequestException({
      code: 'same_report',
      message: 'O sesizare nu poate fi îmbinată cu ea însăși.',
    });
  }
  // Blocăm ambele rânduri, mereu în aceeași ordine (fără blocaje reciproce).
  const locked = await tx
    .select({
      id: reports.id,
      code: reports.code,
      status: reports.status,
      duplicateOf: reports.duplicateOf,
      reporterEmail: reports.reporterEmail,
      emailConfirmedAt: reports.emailConfirmedAt,
    })
    .from(reports)
    .where(
      and(
        eq(reports.institutionId, auth.institutionId),
        inArray(reports.id, [duplicateId, input.intoId]),
      ),
    )
    .orderBy(reports.id)
    .for('update');
  const dup = locked.find((r) => r.id === duplicateId);
  const main = locked.find((r) => r.id === input.intoId);
  if (!dup || !main) {
    throw new NotFoundException({ code: 'not_found', message: 'Sesizarea nu există.' });
  }
  if (dup.status !== input.expectedStatus) {
    throw new ConflictException({
      code: 'stale',
      message: 'Sesizarea a fost modificată între timp. Reîncarcă pagina.',
      currentStatus: dup.status,
    });
  }
  if (
    !OPEN.includes(dup.status) ||
    dup.duplicateOf ||
    !OPEN.includes(main.status) ||
    main.duplicateOf
  ) {
    throw new ConflictException({
      code: 'merge_not_possible',
      message: 'Se pot îmbina doar sesizări încă deschise.',
    });
  }

  await tx
    .update(reports)
    .set({ status: 'closed', duplicateOf: main.id, isPublic: false, updatedAt: new Date() })
    .where(eq(reports.id, dup.id));
  await tx.insert(reportStatusHistory).values({
    institutionId: auth.institutionId,
    reportId: dup.id,
    fromStatus: dup.status,
    toStatus: 'closed',
    actorUserId: auth.userId,
    note: `Îmbinată cu ${main.code} (aceeași problemă).`,
    publicNote: `Problema fusese deja semnalată prin sesizarea ${main.code}. Am unit cele două sesizări: te anunțăm pe email ce se întâmplă cu sesizarea ${main.code}.`,
  });

  // Cine urmărea duplicatul urmărește acum sesizarea principală (fără autorul principalei).
  const emails = new Set<string>();
  // Doar o adresă confirmată devine susținător (altfel ar primi emailuri fără să le fi cerut).
  if (dup.reporterEmail && dup.emailConfirmedAt) emails.add(dup.reporterEmail);
  const dupSupporters = await tx
    .select({ email: reportSupporters.email })
    .from(reportSupporters)
    .where(
      and(
        eq(reportSupporters.reportId, dup.id),
        eq(reportSupporters.institutionId, auth.institutionId),
      ),
    );
  for (const s of dupSupporters) emails.add(s.email);
  if (main.reporterEmail) emails.delete(main.reporterEmail);
  if (emails.size > 0) {
    await tx
      .insert(reportSupporters)
      .values(
        [...emails].map((email) => ({
          institutionId: auth.institutionId,
          reportId: main.id,
          email,
        })),
      )
      .onConflictDoNothing();
  }

  await writeAudit(tx, {
    institutionId: auth.institutionId,
    actorUserId: auth.userId,
    action: 'report.merged',
    entityType: 'report',
    entityId: dup.id,
    metadata: { from: dup.status, into: main.id, intoCode: main.code },
    ipAddress,
  });
  return { from: dup.status, mainCode: main.code, duplicateCode: dup.code };
}
