import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { schema, withTenant, type Db, type Tx } from '@sesizo/db';
import {
  and,
  asc,
  count,
  desc,
  eq,
  ilike,
  inArray,
  lt,
  notInArray,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import type { Response } from 'express';
import { z } from 'zod';
import type { AuthContext, AuthedRequest } from '../auth/auth.types.js';
import { CurrentAuth, Roles } from '../auth/decorators.js';
import type { FileStorage } from '../storage/storage.js';
import type { AppConfig } from '../config.js';
import { statusChangedMessage, type StatusEmailKind } from '../mail/emails.js';
import { Notifier } from '../mail/notifier.js';
import { makeTrackingToken, trackingUrl } from '../public/tracking.js';
import { CONFIG, DB, STORAGE } from '../tokens.js';
import { applyReportAction, ReportActionBody, type ReportAction } from './report-actions.js';

const { reports, categories, attachments, departments, users, reportStatusHistory } = schema;

// Statusuri după care termenul nu mai contează.
const CLOSED_STATUSES = ['resolved', 'rejected', 'redirected', 'closed'] as const;
// „În lucru” în sensul panoului: preluate, dar nerezolvate.
const IN_PROGRESS_STATUSES = ['validated', 'assigned', 'in_progress'] as const;

const ListQuery = z.object({
  filter: z.enum(['all', 'new', 'overdue', 'mine']).default('all'),
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

const Id = z.uuid();

// Ce acțiuni anunță cetățeanul pe email (închiderea și redeschiderea nu).
const STATUS_EMAIL: Partial<Record<ReportAction['type'], StatusEmailKind>> = {
  validate: 'validated',
  assign: 'assigned',
  start: 'in_progress',
  resolve: 'resolved',
  reject: 'rejected',
  redirect: 'redirected',
};

function isOverdue(status: string, dueAt: Date) {
  return !(CLOSED_STATUSES as readonly string[]).includes(status) && dueAt.getTime() < Date.now();
}

/** Text de căutat în siguranță: % și _ nu mai au sens special în LIKE. */
function likePattern(q: string) {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** Sesizările pentru personal (operator și admin). Executantul își va vedea lucrările la Pasul 3. */
@Roles('operator', 'admin')
@Controller('reports')
export class ReportsController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(STORAGE) private readonly storage: FileStorage,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly notifier: Notifier,
  ) {}

  @Get()
  list(
    @CurrentAuth() auth: AuthContext,
    @Query({ schema: ListQuery }) q: z.infer<typeof ListQuery>,
  ) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      const conditions: SQL[] = [eq(reports.institutionId, auth.institutionId)];
      if (q.filter === 'new') conditions.push(eq(reports.status, 'new'));
      if (q.filter === 'mine') conditions.push(eq(reports.assigneeId, auth.userId));
      if (q.filter === 'overdue') {
        conditions.push(
          notInArray(reports.status, [...CLOSED_STATUSES]),
          lt(reports.dueAt, sql`now()`),
        );
      }
      if (q.q) {
        const pattern = likePattern(q.q);
        conditions.push(
          or(
            ilike(reports.code, pattern),
            ilike(reports.title, pattern),
            ilike(reports.addressText, pattern),
            ilike(reports.description, pattern),
          )!,
        );
      }

      const photoCount = tx
        .select({ reportId: attachments.reportId, n: count().as('n') })
        .from(attachments)
        .groupBy(attachments.reportId)
        .as('photo_count');

      const rows = await tx
        .select({
          id: reports.id,
          code: reports.code,
          status: reports.status,
          categoryId: categories.id,
          categoryName: categories.name,
          title: reports.title,
          description: reports.description,
          address: reports.addressText,
          location: reports.location,
          createdAt: reports.createdAt,
          dueAt: reports.dueAt,
          assigneeId: reports.assigneeId,
          photoCount: photoCount.n,
        })
        .from(reports)
        .innerJoin(categories, eq(categories.id, reports.categoryId))
        .leftJoin(photoCount, eq(photoCount.reportId, reports.id))
        .where(and(...conditions))
        .orderBy(desc(reports.createdAt))
        .limit(q.limit)
        .offset(q.offset);

      return rows.map((r) => ({
        id: r.id,
        code: r.code,
        status: r.status,
        category: { id: r.categoryId, name: r.categoryName },
        title: r.title,
        description: r.description,
        address: r.address,
        location: { lat: r.location.y, lng: r.location.x },
        createdAt: r.createdAt,
        dueAt: r.dueAt,
        isOverdue: isOverdue(r.status, r.dueAt),
        isMine: r.assigneeId === auth.userId,
        photoCount: Number(r.photoCount ?? 0),
      }));
    });
  }

  /** Cifrele din capul panoului. Declarată înainte de „:id”, ca „stats” să nu fie luat drept ID. */
  @Get('stats')
  stats(@CurrentAuth() auth: AuthContext) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      // „Azi” = ziua calendaristică din România.
      const startOfToday = sql`(date_trunc('day', now() AT TIME ZONE 'Europe/Bucharest') AT TIME ZONE 'Europe/Bucharest')`;
      const [row] = await tx
        .select({
          newToday: sql<number>`count(*) filter (where ${reports.createdAt} >= ${startOfToday})::int`,
          toValidate: sql<number>`count(*) filter (where ${reports.status} = 'new')::int`,
          inProgress: sql<number>`count(*) filter (where ${inArray(reports.status, [...IN_PROGRESS_STATUSES])})::int`,
          overdue: sql<number>`count(*) filter (where ${notInArray(reports.status, [...CLOSED_STATUSES])} and ${reports.dueAt} < now())::int`,
        })
        .from(reports)
        .where(eq(reports.institutionId, auth.institutionId));

      // Timpul mediu de rezolvare (zile), pentru sesizările rezolvate în ultimele 90 de zile:
      // de la primire până la PRIMA marcare ca rezolvată.
      const [avg] = await tx.execute<{ days: number | null }>(sql`
        SELECT round(avg(extract(epoch FROM (h.resolved_at - r.created_at)) / 86400)::numeric, 1)::float AS days
        FROM ${reports} r
        JOIN (
          SELECT report_id, min(created_at) AS resolved_at
          FROM ${reportStatusHistory}
          WHERE to_status = 'resolved' AND institution_id = ${auth.institutionId}
          GROUP BY report_id
        ) h ON h.report_id = r.id
        WHERE r.institution_id = ${auth.institutionId}
          AND h.resolved_at > now() - interval '90 days'
      `);
      return { ...row!, avgResolutionDays: avg?.days ?? null };
    });
  }

  @Get(':id')
  detail(@CurrentAuth() auth: AuthContext, @Param('id', { schema: Id }) id: string) {
    return withTenant(this.db, auth.institutionId, (tx) => this.loadDetail(tx, auth, id));
  }

  /** Acțiunile operatorului: validare, alocare, rezolvare, respingere etc. Întoarce sesizarea actualizată. */
  @Post(':id/actions')
  @HttpCode(200)
  async act(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: Id }) id: string,
    @Body({ schema: ReportActionBody }) body: ReportAction,
    @Req() req: AuthedRequest,
  ) {
    const { detail, institution, from } = await withTenant(
      this.db,
      auth.institutionId,
      async (tx) => {
        const { from } = await applyReportAction(tx, auth, id, body, req.ip ?? null);
        const [inst] = await tx
          .select({ name: schema.institutions.name, slug: schema.institutions.slug })
          .from(schema.institutions)
          .where(eq(schema.institutions.id, auth.institutionId));
        return { detail: await this.loadDetail(tx, auth, id), institution: inst!, from };
      },
    );

    // După salvare: anunțăm cetățeanul (o problemă la email nu anulează acțiunea).
    // O realocare internă (sesizarea era deja alocată / în lucru) nu e anunțată.
    const isReassign = body.type === 'assign' && (from === 'assigned' || from === 'in_progress');
    const kind = isReassign ? undefined : STATUS_EMAIL[body.type];
    if (kind && detail.reporterEmail) {
      const token = makeTrackingToken(detail.id, this.config.trackingKey);
      await this.notifier.send(
        { institutionId: auth.institutionId, reportId: detail.id, kind: `status_${kind}` },
        statusChangedMessage({
          to: detail.reporterEmail,
          kind,
          code: detail.code,
          institution: institution.name,
          product: this.config.productName,
          trackingUrl: trackingUrl(this.config.publicBaseUrl, institution.slug, token),
          department: detail.department?.name ?? null,
          redirectedTo: detail.redirectedTo,
          publicNote: detail.history.at(-1)?.publicNote ?? null,
        }),
      );
    }
    return detail;
  }

  private async loadDetail(tx: Tx, auth: AuthContext, id: string) {
    const [r] = await tx
      .select({
        id: reports.id,
        code: reports.code,
        status: reports.status,
        categoryId: categories.id,
        categoryName: categories.name,
        suggestedDepartmentId: categories.defaultDepartmentId,
        title: reports.title,
        description: reports.description,
        address: reports.addressText,
        location: reports.location,
        reporterEmail: reports.reporterEmail,
        departmentId: reports.departmentId,
        departmentName: departments.name,
        assigneeId: reports.assigneeId,
        assigneeName: users.name,
        redirectedTo: reports.redirectedTo,
        createdAt: reports.createdAt,
        dueAt: reports.dueAt,
      })
      .from(reports)
      .innerJoin(categories, eq(categories.id, reports.categoryId))
      .leftJoin(departments, eq(departments.id, reports.departmentId))
      .leftJoin(users, eq(users.id, reports.assigneeId))
      .where(and(eq(reports.id, id), eq(reports.institutionId, auth.institutionId)));
    if (!r) throw new NotFoundException({ code: 'not_found', message: 'Sesizarea nu există.' });

    const files = await tx
      .select({
        id: attachments.id,
        kind: attachments.kind,
        width: attachments.width,
        height: attachments.height,
      })
      .from(attachments)
      .where(and(eq(attachments.reportId, id), eq(attachments.institutionId, auth.institutionId)))
      .orderBy(asc(attachments.createdAt));

    const history = await tx
      .select({
        fromStatus: reportStatusHistory.fromStatus,
        toStatus: reportStatusHistory.toStatus,
        actorName: users.name,
        note: reportStatusHistory.note,
        publicNote: reportStatusHistory.publicNote,
        createdAt: reportStatusHistory.createdAt,
      })
      .from(reportStatusHistory)
      .leftJoin(users, eq(users.id, reportStatusHistory.actorUserId))
      .where(
        and(
          eq(reportStatusHistory.reportId, id),
          eq(reportStatusHistory.institutionId, auth.institutionId),
        ),
      )
      .orderBy(asc(reportStatusHistory.createdAt), asc(reportStatusHistory.id));

    return {
      id: r.id,
      code: r.code,
      status: r.status,
      category: { id: r.categoryId, name: r.categoryName },
      suggestedDepartmentId: r.suggestedDepartmentId,
      title: r.title,
      description: r.description,
      address: r.address,
      location: { lat: r.location.y, lng: r.location.x },
      // Date personale: vizibile doar personalului instituției, niciodată public.
      reporterEmail: r.reporterEmail,
      department: r.departmentId ? { id: r.departmentId, name: r.departmentName } : null,
      assignee: r.assigneeId ? { id: r.assigneeId, name: r.assigneeName } : null,
      redirectedTo: r.redirectedTo,
      createdAt: r.createdAt,
      dueAt: r.dueAt,
      isOverdue: isOverdue(r.status, r.dueAt),
      attachments: files,
      history,
    };
  }

  @Get(':id/attachments/:attachmentId')
  async file(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: Id }) id: string,
    @Param('attachmentId', { schema: Id }) attachmentId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const [a] = await withTenant(this.db, auth.institutionId, (tx) =>
      tx
        .select({ storageKey: attachments.storageKey, contentType: attachments.contentType })
        .from(attachments)
        .where(
          and(
            eq(attachments.id, attachmentId),
            eq(attachments.reportId, id),
            eq(attachments.institutionId, auth.institutionId),
          ),
        ),
    );
    if (!a) throw new NotFoundException({ code: 'not_found', message: 'Fișierul nu există.' });

    const data = await this.storage.get(a.storageKey);
    // Pozele pot conține date personale: nu se păstrează în cache-uri intermediare.
    res.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(data, { type: a.contentType, disposition: 'inline' });
  }
}
