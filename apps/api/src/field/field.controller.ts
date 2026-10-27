import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  Body,
  ConflictException,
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
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { schema, withTenant, type Db, type Tx } from '@sesizo/db';
import { ACTION_LIMITS, CLOSED_REPORT_STATUSES, REPORT_LIMITS } from '@sesizo/shared';
import { and, asc, count, desc, eq, inArray, isNull, or, type SQL } from 'drizzle-orm';
import type { Response } from 'express';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import type { AuthContext, AuthedRequest } from '../auth/auth.types.js';
import { CurrentAuth, Roles } from '../auth/decorators.js';
import { InvalidPhotoError, processPhoto } from '../public/photo.js';
import { CitizenUpdatesService } from '../reports/citizen-updates.service.js';
import { applyReportAction } from '../reports/report-actions.js';
import { storageKey, type FileStorage } from '../storage/storage.js';
import { DB, STORAGE } from '../tokens.js';
import { RequiresFeature } from '../features/feature.guard.js';

const { reports, categories, attachments, users, reportNotes } = schema;

const ACTIVE = ['assigned', 'in_progress'] as const;
const MAX_PHOTOS_PER_KIND = 5;
const Id = z.uuid();

const ScopeQuery = z.object({ scope: z.enum(['mine', 'team']).default('mine') });
const NoteBody = z.object({ text: z.string().trim().min(1).max(2000) });
const DoneBody = z.object({
  publicNote: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.string().trim().max(ACTION_LIMITS.publicNoteMaxLength).optional(),
  ),
});
const PhotoBody = z.object({ kind: z.enum(['before', 'after']) });

/**
 * Echipele din teren (executanții), pe telefon.
 * Un executant vede: lucrările alocate lui + cele ale echipei (departamentului) fără responsabil.
 * Nu vede datele de contact ale cetățeanului (nu are nevoie de ele).
 */
@RequiresFeature('fieldTeam')
@Roles('field_worker')
@Controller('field/tasks')
export class FieldController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(STORAGE) private readonly storage: FileStorage,
    private readonly citizenUpdates: CitizenUpdatesService,
  ) {}

  private async myDepartment(tx: Tx, auth: AuthContext): Promise<string | null> {
    const [me] = await tx
      .select({ departmentId: users.departmentId })
      .from(users)
      .where(and(eq(users.id, auth.userId), eq(users.institutionId, auth.institutionId)));
    return me?.departmentId ?? null;
  }

  private scopeCondition(
    auth: AuthContext,
    departmentId: string | null,
    scope: 'mine' | 'team',
  ): SQL {
    const base = and(
      eq(reports.institutionId, auth.institutionId),
      inArray(reports.status, [...ACTIVE]),
    )!;
    if (scope === 'mine') return and(base, eq(reports.assigneeId, auth.userId))!;
    // Fără echipă: lista echipei e goală.
    if (!departmentId) return and(base, eq(reports.id, '00000000-0000-0000-0000-000000000000'))!;
    return and(base, eq(reports.departmentId, departmentId), isNull(reports.assigneeId))!;
  }

  @Get()
  list(
    @CurrentAuth() auth: AuthContext,
    @Query({ schema: ScopeQuery }) q: z.infer<typeof ScopeQuery>,
  ) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      const dep = await this.myDepartment(tx, auth);
      const [mine] = await tx
        .select({ n: count() })
        .from(reports)
        .where(this.scopeCondition(auth, dep, 'mine'));
      const [team] = await tx
        .select({ n: count() })
        .from(reports)
        .where(this.scopeCondition(auth, dep, 'team'));
      const rows = await tx
        .select({
          id: reports.id,
          code: reports.code,
          status: reports.status,
          title: reports.title,
          description: reports.description,
          category: categories.name,
          address: reports.addressText,
          location: reports.location,
          dueAt: reports.dueAt,
        })
        .from(reports)
        .innerJoin(categories, eq(categories.id, reports.categoryId))
        .where(this.scopeCondition(auth, dep, q.scope))
        .orderBy(asc(reports.dueAt))
        .limit(100);
      return {
        counts: { mine: mine?.n ?? 0, team: team?.n ?? 0 },
        hasTeam: dep !== null,
        items: rows.map((r) => ({
          id: r.id,
          code: r.code,
          status: r.status,
          title: r.title ?? r.description?.split('\n')[0]?.slice(0, 80) ?? r.category,
          category: r.category,
          address: r.address,
          location: { lat: r.location.y, lng: r.location.x },
          dueAt: r.dueAt,
          isOverdue: r.dueAt.getTime() < Date.now(),
        })),
      };
    });
  }

  /** Sesizarea, dacă executantul are dreptul s-o vadă (a lui sau a echipei, fără responsabil). */
  private async loadTask(tx: Tx, auth: AuthContext, id: string, lock = false) {
    const dep = await this.myDepartment(tx, auth);
    const visible = or(
      eq(reports.assigneeId, auth.userId),
      dep ? and(eq(reports.departmentId, dep), isNull(reports.assigneeId)) : undefined,
    );
    const q = tx
      .select({
        id: reports.id,
        code: reports.code,
        status: reports.status,
        title: reports.title,
        description: reports.description,
        category: categories.name,
        address: reports.addressText,
        location: reports.location,
        dueAt: reports.dueAt,
        assigneeId: reports.assigneeId,
      })
      .from(reports)
      .innerJoin(categories, eq(categories.id, reports.categoryId))
      .where(and(eq(reports.id, id), eq(reports.institutionId, auth.institutionId), visible));
    const [r] = lock ? await q.for('update', { of: reports }) : await q;
    if (!r) throw new NotFoundException({ code: 'not_found', message: 'Lucrarea nu există.' });
    return r;
  }

  private requireMine(task: { assigneeId: string | null }, auth: AuthContext) {
    if (task.assigneeId !== auth.userId) {
      throw new ConflictException({
        code: 'not_mine',
        message: 'Preia lucrarea înainte de a lucra la ea.',
      });
    }
  }

  @Get(':id')
  detail(@CurrentAuth() auth: AuthContext, @Param('id', { schema: Id }) id: string) {
    return withTenant(this.db, auth.institutionId, (tx) => this.loadDetail(tx, auth, id));
  }

  private async loadDetail(tx: Tx, auth: AuthContext, id: string) {
    const t = await this.loadTask(tx, auth, id);
    const files = await tx
      .select({ id: attachments.id, kind: attachments.kind })
      .from(attachments)
      .where(and(eq(attachments.reportId, id), eq(attachments.institutionId, auth.institutionId)))
      .orderBy(asc(attachments.createdAt));
    const notes = await tx
      .select({ text: reportNotes.text, author: users.name, createdAt: reportNotes.createdAt })
      .from(reportNotes)
      .leftJoin(users, eq(users.id, reportNotes.authorUserId))
      .where(and(eq(reportNotes.reportId, id), eq(reportNotes.institutionId, auth.institutionId)))
      .orderBy(desc(reportNotes.createdAt));
    return {
      id: t.id,
      code: t.code,
      status: t.status,
      title: t.title ?? t.description?.split('\n')[0]?.slice(0, 80) ?? t.category,
      category: t.category,
      description: t.description,
      address: t.address,
      location: { lat: t.location.y, lng: t.location.x },
      dueAt: t.dueAt,
      isOverdue:
        t.dueAt.getTime() < Date.now() &&
        !(CLOSED_REPORT_STATUSES as readonly string[]).includes(t.status),
      isMine: t.assigneeId === auth.userId,
      canClaim: t.assigneeId === null,
      attachments: files,
      notes: notes.map((n) => ({ text: n.text, author: n.author, createdAt: n.createdAt })),
    };
  }

  @Get(':id/attachments/:attachmentId')
  async file(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: Id }) id: string,
    @Param('attachmentId', { schema: Id }) attachmentId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const key = await withTenant(this.db, auth.institutionId, async (tx) => {
      await this.loadTask(tx, auth, id);
      const [a] = await tx
        .select({ storageKey: attachments.storageKey })
        .from(attachments)
        .where(
          and(
            eq(attachments.id, attachmentId),
            eq(attachments.reportId, id),
            eq(attachments.institutionId, auth.institutionId),
          ),
        );
      return a?.storageKey;
    });
    if (!key) throw new NotFoundException({ code: 'not_found', message: 'Fișierul nu există.' });
    res.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(await this.storage.get(key), {
      type: 'image/jpeg',
      disposition: 'inline',
    });
  }

  /** „Preiau eu”: o lucrare a echipei, fără responsabil, devine a mea. */
  @Post(':id/claim')
  @HttpCode(200)
  claim(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: Id }) id: string,
    @Req() req: AuthedRequest,
  ) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      const t = await this.loadTask(tx, auth, id, true);
      if (t.assigneeId !== null) {
        throw new ConflictException({
          code: 'already_taken',
          message: 'Lucrarea a fost deja preluată de un coleg.',
        });
      }
      await tx
        .update(reports)
        .set({ assigneeId: auth.userId, updatedAt: new Date() })
        .where(and(eq(reports.id, id), isNull(reports.assigneeId)));
      await writeAudit(tx, {
        institutionId: auth.institutionId,
        actorUserId: auth.userId,
        action: 'report.claim',
        entityType: 'report',
        entityId: id,
        ipAddress: req.ip ?? null,
      });
      return this.loadDetail(tx, auth, id);
    });
  }

  @Post(':id/start')
  @HttpCode(200)
  async start(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: Id }) id: string,
    @Req() req: AuthedRequest,
  ) {
    const detail = await withTenant(this.db, auth.institutionId, async (tx) => {
      const t = await this.loadTask(tx, auth, id, true);
      this.requireMine(t, auth);
      await applyReportAction(
        tx,
        auth,
        id,
        { type: 'start', expectedStatus: t.status },
        req.ip ?? null,
      );
      return this.loadDetail(tx, auth, id);
    });
    await this.citizenUpdates.afterAction(auth.institutionId, id, 'start', 'assigned');
    return detail;
  }

  @Post(':id/notes')
  @HttpCode(201)
  addNote(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: Id }) id: string,
    @Body({ schema: NoteBody }) body: z.infer<typeof NoteBody>,
  ) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      const t = await this.loadTask(tx, auth, id);
      this.requireMine(t, auth);
      await tx.insert(reportNotes).values({
        institutionId: auth.institutionId,
        reportId: id,
        authorUserId: auth.userId,
        text: body.text,
      });
      return this.loadDetail(tx, auth, id);
    });
  }

  /** Poza „înainte” sau „după”, făcută de executant. */
  @Post(':id/photos')
  @HttpCode(201)
  @UseInterceptors(
    FileInterceptor('photo', {
      limits: { fileSize: REPORT_LIMITS.photoMaxBytes, files: 1, fields: 3 },
    }),
  )
  async addPhoto(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: Id }) id: string,
    @Body({ schema: PhotoBody }) body: z.infer<typeof PhotoBody>,
    @UploadedFile() photo: { buffer: Buffer } | undefined,
  ) {
    if (!photo)
      throw new BadRequestException({ code: 'photo_required', message: 'Adaugă o poză.' });
    let processed;
    try {
      processed = await processPhoto(photo.buffer);
    } catch (e) {
      if (e instanceof InvalidPhotoError) {
        throw new BadRequestException({ code: 'invalid_photo', message: e.message });
      }
      throw e;
    }
    return withTenant(this.db, auth.institutionId, async (tx) => {
      const t = await this.loadTask(tx, auth, id, true);
      this.requireMine(t, auth);
      const [{ n } = { n: 0 }] = await tx
        .select({ n: count() })
        .from(attachments)
        .where(and(eq(attachments.reportId, id), eq(attachments.kind, body.kind)));
      if (n >= MAX_PHOTOS_PER_KIND) {
        throw new BadRequestException({
          code: 'too_many_photos',
          message: 'Ai adăugat deja numărul maxim de poze.',
        });
      }
      const fileId = randomUUID();
      const key = storageKey(auth.institutionId, id, fileId);
      await tx.insert(attachments).values({
        id: fileId,
        institutionId: auth.institutionId,
        reportId: id,
        kind: body.kind,
        uploadedBy: auth.userId,
        storageKey: key,
        contentType: processed.contentType,
        sizeBytes: processed.data.length,
        width: processed.width,
        height: processed.height,
      });
      await this.storage.put(key, processed.data);
      return this.loadDetail(tx, auth, id);
    });
  }

  /** „Gata”: problema e rezolvată. Cere cel puțin o poză „după”. */
  @Post(':id/done')
  @HttpCode(200)
  async done(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: Id }) id: string,
    @Body({ schema: DoneBody }) body: z.infer<typeof DoneBody>,
    @Req() req: AuthedRequest,
  ) {
    const detail = await withTenant(this.db, auth.institutionId, async (tx) => {
      const t = await this.loadTask(tx, auth, id, true);
      this.requireMine(t, auth);
      const [{ n } = { n: 0 }] = await tx
        .select({ n: count() })
        .from(attachments)
        .where(and(eq(attachments.reportId, id), eq(attachments.kind, 'after')));
      if (n === 0) {
        throw new BadRequestException({
          code: 'after_photo_required',
          message: 'Adaugă o poză „după”, ca cetățeanul să vadă rezultatul.',
        });
      }
      await applyReportAction(
        tx,
        auth,
        id,
        { type: 'resolve', expectedStatus: t.status, publicNote: body.publicNote },
        req.ip ?? null,
      );
      return this.loadDetail(tx, auth, id);
    });
    await this.citizenUpdates.afterAction(auth.institutionId, id, 'resolve', 'in_progress');
    return detail;
  }
}
