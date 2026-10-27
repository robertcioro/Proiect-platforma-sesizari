import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { schema, type Tx } from '@sesizo/db';
import { ACTION_LIMITS, canTransition, REPORT_STATUSES, type ReportStatus } from '@sesizo/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import type { AuthContext } from '../auth/auth.types.js';
import { FEATURE_DISABLED, readFeatures } from '../features/features.service.js';
import { registerReport } from '../public/report-code.js';

const { reports, reportStatusHistory, departments, users } = schema;

const optionalText = (max: number) =>
  z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.string().trim().max(max).optional(),
  );
const requiredText = (max: number) => z.string().trim().min(3).max(max);

const base = {
  // Statusul pe care îl vedea operatorul: dacă între timp altcineva a modificat sesizarea, refuzăm.
  expectedStatus: z.enum(REPORT_STATUSES),
  note: optionalText(ACTION_LIMITS.internalNoteMaxLength),
};

export const ReportActionBody = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('validate'),
    ...base,
    title: optionalText(ACTION_LIMITS.titleMaxLength),
  }),
  z.object({
    type: z.literal('assign'),
    ...base,
    departmentId: z.uuid(),
    assigneeId: z.preprocess((v) => (v === '' ? undefined : v), z.uuid().optional()),
    title: optionalText(ACTION_LIMITS.titleMaxLength),
    publicNote: optionalText(ACTION_LIMITS.publicNoteMaxLength),
  }),
  z.object({ type: z.literal('start'), ...base }),
  z.object({
    type: z.literal('resolve'),
    ...base,
    publicNote: optionalText(ACTION_LIMITS.publicNoteMaxLength),
  }),
  z.object({ type: z.literal('close'), ...base }),
  z.object({ type: z.literal('reopen'), ...base }),
  z.object({
    type: z.literal('reject'),
    ...base,
    // Motivul respingerii e obligatoriu și va fi văzut de cetățean.
    publicNote: requiredText(ACTION_LIMITS.publicNoteMaxLength),
  }),
  z.object({
    type: z.literal('redirect'),
    ...base,
    redirectTo: requiredText(ACTION_LIMITS.redirectToMaxLength),
    publicNote: requiredText(ACTION_LIMITS.publicNoteMaxLength),
  }),
]);
export type ReportAction = z.infer<typeof ReportActionBody>;

const TARGET: Record<ReportAction['type'], ReportStatus> = {
  validate: 'validated',
  assign: 'assigned',
  start: 'in_progress',
  resolve: 'resolved',
  close: 'closed',
  reopen: 'in_progress',
  reject: 'rejected',
  redirect: 'redirected',
};

/**
 * Aplică o acțiune a operatorului asupra unei sesizări, în tranzacția dată (cu context de instituție).
 * Verifică: existența, statusul așteptat, tranziția permisă, departamentul/persoana din aceeași instituție.
 */
export async function applyReportAction(
  tx: Tx,
  auth: AuthContext,
  reportId: string,
  action: ReportAction,
  ipAddress: string | null,
): Promise<{ from: ReportStatus; to: ReportStatus }> {
  // Blocăm rândul: două acțiuni simultane asupra aceleiași sesizări se execută pe rând.
  const [report] = await tx
    .select({ status: reports.status })
    .from(reports)
    .where(and(eq(reports.id, reportId), eq(reports.institutionId, auth.institutionId)))
    .for('update');
  if (!report) throw new NotFoundException({ code: 'not_found', message: 'Sesizarea nu există.' });

  if (report.status !== action.expectedStatus) {
    throw new ConflictException({
      code: 'stale',
      message: 'Sesizarea a fost modificată între timp. Reîncarcă pagina.',
      currentStatus: report.status,
    });
  }

  const from = report.status;
  const to = TARGET[action.type];
  if (!canTransition(from, to)) {
    throw new ConflictException({
      code: 'invalid_transition',
      message: 'Acțiunea nu este permisă pentru statusul curent.',
    });
  }

  const features = await readFeatures(tx, auth.institutionId);
  if (action.type === 'redirect' && !features.redirect)
    throw new NotFoundException(FEATURE_DISABLED);

  const update: Partial<typeof reports.$inferInsert> = { status: to, updatedAt: new Date() };
  if ((action.type === 'validate' || action.type === 'assign') && action.title) {
    update.title = action.title;
  }

  if (action.type === 'assign') {
    const [dep] = await tx
      .select({ id: departments.id })
      .from(departments)
      .where(
        and(
          eq(departments.id, action.departmentId),
          eq(departments.institutionId, auth.institutionId),
        ),
      );
    if (!dep) {
      throw new BadRequestException({
        code: 'invalid_department',
        message: 'Departamentul nu există.',
      });
    }
    if (action.assigneeId) {
      const [person] = await tx
        .select({ id: users.id })
        .from(users)
        .where(
          and(
            eq(users.id, action.assigneeId),
            eq(users.institutionId, auth.institutionId),
            eq(users.isActive, true),
            // Contul de suport al platformei nu primește lucrări.
            eq(users.isSupport, false),
            inArray(
              users.role,
              features.fieldTeam ? ['operator', 'field_worker', 'admin'] : ['operator', 'admin'],
            ),
          ),
        );
      if (!person) {
        throw new BadRequestException({ code: 'invalid_assignee', message: 'Persoana nu există.' });
      }
    }
    update.departmentId = action.departmentId;
    update.assigneeId = action.assigneeId ?? null;
  }
  if (action.type === 'redirect') update.redirectedTo = action.redirectTo;
  // Harta publică: o sesizare apare după ce operatorul o validează (prima dată, din „Nouă”).
  // Una respinsă sau redirecționată nu mai apare.
  if (from === 'new' && (to === 'validated' || to === 'assigned')) update.isPublic = true;
  if (to === 'rejected' || to === 'redirected') update.isPublic = false;
  // O nouă rezolvare: cetățeanul își poate spune din nou părerea.
  if (to === 'resolved') {
    update.citizenFeedback = null;
    update.citizenFeedbackAt = null;
  }

  await tx.update(reports).set(update).where(eq(reports.id, reportId));
  // Validată de operator înainte ca cetățeanul să confirme emailul: o înregistrăm acum
  // (numărul din registru și termenul legal pornesc la validare).
  if (from === 'new' && to !== 'rejected') {
    await registerReport(tx, auth.institutionId, reportId);
  }

  // „Validează și alocă” dintr-o sesizare nouă: în istoric apar ambii pași.
  const steps: Array<[ReportStatus, ReportStatus]> =
    action.type === 'assign' && from === 'new'
      ? [
          ['new', 'validated'],
          ['validated', 'assigned'],
        ]
      : [[from, to]];

  const publicNote = 'publicNote' in action ? (action.publicNote ?? null) : null;
  for (const [i, [f, t]] of steps.entries()) {
    const last = i === steps.length - 1;
    await tx.insert(reportStatusHistory).values({
      institutionId: auth.institutionId,
      reportId,
      fromStatus: f,
      toStatus: t,
      actorUserId: auth.userId,
      note: last ? (action.note ?? null) : null,
      publicNote: last ? publicNote : null,
    });
  }

  await writeAudit(tx, {
    institutionId: auth.institutionId,
    actorUserId: auth.userId,
    action: `report.${action.type}`,
    entityType: 'report',
    entityId: reportId,
    metadata: { from, to },
    ipAddress,
  });
  return { from, to };
}
