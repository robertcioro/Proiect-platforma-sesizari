import {
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { schema, withTenant, type Db } from '@sesizo/db';
import { and, asc, count, desc, eq } from 'drizzle-orm';
import type { Response } from 'express';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types.js';
import { CurrentAuth, Roles } from '../auth/decorators.js';
import type { FileStorage } from '../storage/storage.js';
import { DB, STORAGE } from '../tokens.js';

const { reports, categories, attachments } = schema;

// Statusuri după care termenul nu mai contează.
const CLOSED_STATUSES = new Set(['resolved', 'rejected', 'redirected', 'closed']);

const ListQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

const Id = z.uuid();

/** Sesizările pentru personal (operator și admin). Executantul își va vedea lucrările la Pasul 3. */
@Roles('operator', 'admin')
@Controller('reports')
export class ReportsController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(STORAGE) private readonly storage: FileStorage,
  ) {}

  @Get()
  list(
    @CurrentAuth() auth: AuthContext,
    @Query({ schema: ListQuery }) q: z.infer<typeof ListQuery>,
  ) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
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
          description: reports.description,
          location: reports.location,
          createdAt: reports.createdAt,
          dueAt: reports.dueAt,
          photoCount: photoCount.n,
        })
        .from(reports)
        .innerJoin(categories, eq(categories.id, reports.categoryId))
        .leftJoin(photoCount, eq(photoCount.reportId, reports.id))
        .where(eq(reports.institutionId, auth.institutionId))
        .orderBy(desc(reports.createdAt))
        .limit(q.limit)
        .offset(q.offset);

      const now = Date.now();
      return rows.map((r) => ({
        id: r.id,
        code: r.code,
        status: r.status,
        category: { id: r.categoryId, name: r.categoryName },
        description: r.description,
        location: { lat: r.location.y, lng: r.location.x },
        createdAt: r.createdAt,
        dueAt: r.dueAt,
        isOverdue: !CLOSED_STATUSES.has(r.status) && r.dueAt.getTime() < now,
        photoCount: Number(r.photoCount ?? 0),
      }));
    });
  }

  @Get(':id')
  detail(@CurrentAuth() auth: AuthContext, @Param('id', { schema: Id }) id: string) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      const [r] = await tx
        .select({
          id: reports.id,
          code: reports.code,
          status: reports.status,
          categoryId: categories.id,
          categoryName: categories.name,
          description: reports.description,
          location: reports.location,
          reporterEmail: reports.reporterEmail,
          createdAt: reports.createdAt,
          dueAt: reports.dueAt,
        })
        .from(reports)
        .innerJoin(categories, eq(categories.id, reports.categoryId))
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

      return {
        id: r.id,
        code: r.code,
        status: r.status,
        category: { id: r.categoryId, name: r.categoryName },
        description: r.description,
        location: { lat: r.location.y, lng: r.location.x },
        // Date personale: vizibile doar personalului instituției, niciodată public.
        reporterEmail: r.reporterEmail,
        createdAt: r.createdAt,
        dueAt: r.dueAt,
        isOverdue: !CLOSED_STATUSES.has(r.status) && r.dueAt.getTime() < Date.now(),
        attachments: files,
      };
    });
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
