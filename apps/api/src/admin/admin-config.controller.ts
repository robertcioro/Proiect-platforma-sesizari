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
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { schema, withTenant, type Db, type Tx } from '@sesizo/db';
import { and, asc, count, desc, eq, gte, lt, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import type { AuthContext, AuthedRequest } from '../auth/auth.types.js';
import { CurrentAuth, Roles } from '../auth/decorators.js';
import { RequireRecentAuth } from '../auth/recent-auth.guard.js';
import { DB } from '../tokens.js';
import { AuditExportBody, collectAuditExport, type AuditExportFilter } from './audit-export.js';

const { departments, categories, responseTemplates, users, reports, auditLog } = schema;

const Id = z.uuid();
const optionalEmail = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
  z.email().max(254).nullable().optional(),
);
const optionalUuid = z.preprocess((v) => (v === '' ? null : v), z.uuid().nullable().optional());

const DepartmentBody = z.object({ name: z.string().trim().min(2).max(120), email: optionalEmail });
const DepartmentPatch = DepartmentBody.partial();

// Termen: maximum 30 de zile (OG 27/2002).
const CategoryBody = z.object({
  name: z.string().trim().min(2).max(60),
  examples: z.preprocess(
    (v) => (v === '' ? null : v),
    z.string().trim().max(80).nullable().optional(),
  ),
  slaHours: z.coerce.number().int().min(1).max(720),
  defaultDepartmentId: optionalUuid,
  isActive: z.boolean().optional(),
});
const CategoryPatch = CategoryBody.partial();

const TemplateBody = z.object({
  title: z.string().trim().min(2).max(80),
  body: z.string().trim().min(3).max(2000),
  isActive: z.boolean().optional(),
});
const TemplatePatch = TemplateBody.partial();

const OrderBody = z.object({ ids: z.array(z.uuid()).min(1).max(200) });

const AuditQuery = z.object({
  action: z.string().trim().max(60).optional(),
  userId: z.uuid().optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
  offset: z.coerce.number().int().min(0).default(0),
});

/** Configurarea instituției: departamente, categorii, răspunsuri-șablon, jurnal de audit. Doar adminul. */
@Roles('admin')
@Controller('admin')
export class AdminConfigController {
  constructor(@Inject(DB) private readonly db: Db) {}

  // ---------- Departamente ----------

  @Get('departments')
  listDepartments(@CurrentAuth() auth: AuthContext) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      const rows = await tx
        .select({ id: departments.id, name: departments.name, email: departments.email })
        .from(departments)
        .where(eq(departments.institutionId, auth.institutionId))
        .orderBy(asc(departments.name));
      const members = await tx
        .select({ departmentId: users.departmentId, n: count() })
        .from(users)
        .where(and(eq(users.institutionId, auth.institutionId), eq(users.isActive, true)))
        .groupBy(users.departmentId);
      return rows.map((d) => ({
        ...d,
        members: members.find((m) => m.departmentId === d.id)?.n ?? 0,
      }));
    });
  }

  @Post('departments')
  @HttpCode(201)
  createDepartment(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: DepartmentBody }) body: z.infer<typeof DepartmentBody>,
    @Req() req: AuthedRequest,
  ) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      const [d] = await tx
        .insert(departments)
        .values({ institutionId: auth.institutionId, name: body.name, email: body.email ?? null })
        .returning({ id: departments.id });
      await this.audit(tx, auth, req, 'department.created', 'department', d!.id);
      return { id: d!.id };
    });
  }

  @Patch('departments/:id')
  updateDepartment(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: Id }) id: string,
    @Body({ schema: DepartmentPatch }) body: z.infer<typeof DepartmentPatch>,
    @Req() req: AuthedRequest,
  ) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      const updated = await tx
        .update(departments)
        .set({
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.email !== undefined ? { email: body.email } : {}),
          updatedAt: new Date(),
        })
        .where(and(eq(departments.id, id), eq(departments.institutionId, auth.institutionId)))
        .returning({ id: departments.id });
      if (updated.length === 0)
        throw new NotFoundException({ code: 'not_found', message: 'Departamentul nu există.' });
      await this.audit(tx, auth, req, 'department.updated', 'department', id);
      return { status: 'ok' };
    });
  }

  // ---------- Categorii ----------

  @Get('categories')
  listCategories(@CurrentAuth() auth: AuthContext) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      const rows = await tx
        .select({
          id: categories.id,
          name: categories.name,
          examples: categories.examples,
          slaHours: categories.slaHours,
          defaultDepartmentId: categories.defaultDepartmentId,
          departmentName: departments.name,
          position: categories.position,
          isActive: categories.isActive,
        })
        .from(categories)
        .leftJoin(departments, eq(departments.id, categories.defaultDepartmentId))
        .where(eq(categories.institutionId, auth.institutionId))
        .orderBy(asc(categories.position), asc(categories.name));
      const used = await tx
        .select({ categoryId: reports.categoryId, n: count() })
        .from(reports)
        .where(eq(reports.institutionId, auth.institutionId))
        .groupBy(reports.categoryId);
      return rows.map((c) => ({ ...c, reports: used.find((u) => u.categoryId === c.id)?.n ?? 0 }));
    });
  }

  @Post('categories')
  @HttpCode(201)
  createCategory(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: CategoryBody }) body: z.infer<typeof CategoryBody>,
    @Req() req: AuthedRequest,
  ) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      if (body.defaultDepartmentId)
        await this.requireDepartment(tx, auth, body.defaultDepartmentId);
      const [{ max } = { max: 0 }] = await tx
        .select({ max: count() })
        .from(categories)
        .where(eq(categories.institutionId, auth.institutionId));
      const [c] = await tx
        .insert(categories)
        .values({
          institutionId: auth.institutionId,
          name: body.name,
          examples: body.examples ?? null,
          slaHours: body.slaHours,
          defaultDepartmentId: body.defaultDepartmentId ?? null,
          isActive: body.isActive ?? true,
          position: max + 1,
        })
        .returning({ id: categories.id });
      await this.audit(tx, auth, req, 'category.created', 'category', c!.id);
      return { id: c!.id };
    });
  }

  /** Modificarea termenului se aplică doar sesizărilor NOI (termenele existente nu se schimbă). */
  @Patch('categories/:id')
  updateCategory(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: Id }) id: string,
    @Body({ schema: CategoryPatch }) body: z.infer<typeof CategoryPatch>,
    @Req() req: AuthedRequest,
  ) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      if (body.defaultDepartmentId)
        await this.requireDepartment(tx, auth, body.defaultDepartmentId);
      if (body.isActive === false) {
        const [active] = await tx
          .select({ n: count() })
          .from(categories)
          .where(
            and(eq(categories.institutionId, auth.institutionId), eq(categories.isActive, true)),
          );
        if ((active?.n ?? 0) <= 1) {
          throw new ConflictException({
            code: 'last_category',
            message: 'Cetățenii trebuie să aibă cel puțin o categorie din care să aleagă.',
          });
        }
      }
      const updated = await tx
        .update(categories)
        .set({
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.examples !== undefined ? { examples: body.examples } : {}),
          ...(body.slaHours !== undefined ? { slaHours: body.slaHours } : {}),
          ...(body.defaultDepartmentId !== undefined
            ? { defaultDepartmentId: body.defaultDepartmentId }
            : {}),
          ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
          updatedAt: new Date(),
        })
        .where(and(eq(categories.id, id), eq(categories.institutionId, auth.institutionId)))
        .returning({ id: categories.id });
      if (updated.length === 0)
        throw new NotFoundException({ code: 'not_found', message: 'Categoria nu există.' });
      await this.audit(tx, auth, req, 'category.updated', 'category', id, {
        changes: Object.keys(body),
      });
      return { status: 'ok' };
    });
  }

  @Post('categories/order')
  @HttpCode(200)
  orderCategories(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: OrderBody }) body: z.infer<typeof OrderBody>,
    @Req() req: AuthedRequest,
  ) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      for (const [i, id] of body.ids.entries()) {
        await tx
          .update(categories)
          .set({ position: i + 1 })
          .where(and(eq(categories.id, id), eq(categories.institutionId, auth.institutionId)));
      }
      await this.audit(tx, auth, req, 'category.reordered', 'category', null);
      return { status: 'ok' };
    });
  }

  // ---------- Răspunsuri-șablon ----------

  @Get('templates')
  listTemplates(@CurrentAuth() auth: AuthContext) {
    return withTenant(this.db, auth.institutionId, (tx) =>
      tx
        .select({
          id: responseTemplates.id,
          title: responseTemplates.title,
          body: responseTemplates.body,
          position: responseTemplates.position,
          isActive: responseTemplates.isActive,
        })
        .from(responseTemplates)
        .where(eq(responseTemplates.institutionId, auth.institutionId))
        .orderBy(asc(responseTemplates.position), asc(responseTemplates.title)),
    );
  }

  @Post('templates')
  @HttpCode(201)
  createTemplate(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: TemplateBody }) body: z.infer<typeof TemplateBody>,
    @Req() req: AuthedRequest,
  ) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      const [{ max } = { max: 0 }] = await tx
        .select({ max: count() })
        .from(responseTemplates)
        .where(eq(responseTemplates.institutionId, auth.institutionId));
      const [t] = await tx
        .insert(responseTemplates)
        .values({
          institutionId: auth.institutionId,
          title: body.title,
          body: body.body,
          isActive: body.isActive ?? true,
          position: max + 1,
        })
        .returning({ id: responseTemplates.id });
      await this.audit(tx, auth, req, 'template.created', 'template', t!.id);
      return { id: t!.id };
    });
  }

  @Patch('templates/:id')
  updateTemplate(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: Id }) id: string,
    @Body({ schema: TemplatePatch }) body: z.infer<typeof TemplatePatch>,
    @Req() req: AuthedRequest,
  ) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      const updated = await tx
        .update(responseTemplates)
        .set({ ...body, updatedAt: new Date() })
        .where(
          and(
            eq(responseTemplates.id, id),
            eq(responseTemplates.institutionId, auth.institutionId),
          ),
        )
        .returning({ id: responseTemplates.id });
      if (updated.length === 0)
        throw new NotFoundException({ code: 'not_found', message: 'Șablonul nu există.' });
      await this.audit(tx, auth, req, 'template.updated', 'template', id);
      return { status: 'ok' };
    });
  }

  @Post('templates/order')
  @HttpCode(200)
  orderTemplates(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: OrderBody }) body: z.infer<typeof OrderBody>,
    @Req() req: AuthedRequest,
  ) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      for (const [i, id] of body.ids.entries()) {
        await tx
          .update(responseTemplates)
          .set({ position: i + 1 })
          .where(
            and(
              eq(responseTemplates.id, id),
              eq(responseTemplates.institutionId, auth.institutionId),
            ),
          );
      }
      await this.audit(tx, auth, req, 'template.reordered', 'template', null);
      return { status: 'ok' };
    });
  }

  // ---------- Jurnal de audit ----------

  /**
   * Verificarea jurnalului: baza de date recalculează lanțul de amprente al instituției. Dacă un
   * rând a fost modificat sau șters direct în bază, întoarce data rândului unde se rupe lanțul.
   */
  @Get('audit/integrity')
  auditIntegrity(@CurrentAuth() auth: AuthContext) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      const [r] = await tx.execute<{ checked: string; broken_id: string | null }>(
        sql`select checked, broken_id from audit_verify_chain()`,
      );
      const brokenId = r?.broken_id ?? null;
      let brokenAt: Date | null = null;
      if (brokenId) {
        const [b] = await tx
          .select({ createdAt: auditLog.createdAt })
          .from(auditLog)
          .where(
            and(eq(auditLog.id, Number(brokenId)), eq(auditLog.institutionId, auth.institutionId)),
          );
        brokenAt = b?.createdAt ?? null;
      }
      return { checked: Number(r?.checked ?? 0), intact: brokenId === null, brokenAt };
    });
  }

  /**
   * Exportul jurnalului pentru un control: rândurile filtrate, verificarea lanțului și amprenta
   * ultimului rând. Cere confirmarea identității, iar exportul însuși intră în jurnal.
   */
  @RequireRecentAuth()
  @Post('audit/export')
  @HttpCode(200)
  auditExport(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: AuditExportBody }) body: AuditExportFilter,
    @Req() req: AuthedRequest,
  ) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      const data = await collectAuditExport(tx, auth.institutionId, body);
      await this.audit(tx, auth, req, 'audit.exported', 'institution', auth.institutionId, {
        ...body,
        rows: data.rows.length,
      });
      const [inst] = await tx
        .select({ name: schema.institutions.name })
        .from(schema.institutions)
        .where(eq(schema.institutions.id, auth.institutionId));
      return { institution: inst?.name ?? '', exportedAt: new Date(), filter: body, ...data };
    });
  }

  @Get('audit')
  audit_(
    @CurrentAuth() auth: AuthContext,
    @Query({ schema: AuditQuery }) q: z.infer<typeof AuditQuery>,
  ) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      const conditions: SQL[] = [eq(auditLog.institutionId, auth.institutionId)];
      if (q.action) conditions.push(eq(auditLog.action, q.action));
      if (q.userId) conditions.push(eq(auditLog.actorUserId, q.userId));
      // Zilele sunt ale României (inclusiv ora de vară/iarnă).
      if (q.from) {
        conditions.push(
          gte(
            auditLog.createdAt,
            sql`(${q.from}::date)::timestamp AT TIME ZONE 'Europe/Bucharest'`,
          ),
        );
      }
      if (q.to) {
        conditions.push(
          lt(
            auditLog.createdAt,
            sql`((${q.to}::date + 1))::timestamp AT TIME ZONE 'Europe/Bucharest'`,
          ),
        );
      }
      const rows = await tx
        .select({
          id: auditLog.id,
          action: auditLog.action,
          entityType: auditLog.entityType,
          entityId: auditLog.entityId,
          actorName: users.name,
          actorEmail: users.email,
          metadata: auditLog.metadata,
          ipAddress: auditLog.ipAddress,
          createdAt: auditLog.createdAt,
        })
        .from(auditLog)
        .leftJoin(users, eq(users.id, auditLog.actorUserId))
        .where(and(...conditions))
        .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
        .limit(q.limit)
        .offset(q.offset);
      return rows;
    });
  }

  // ---------- detalii interne ----------

  private async requireDepartment(tx: Tx, auth: AuthContext, departmentId: string) {
    const [d] = await tx
      .select({ id: departments.id })
      .from(departments)
      .where(
        and(eq(departments.id, departmentId), eq(departments.institutionId, auth.institutionId)),
      );
    if (!d)
      throw new BadRequestException({
        code: 'invalid_department',
        message: 'Departamentul nu există.',
      });
  }

  private audit(
    tx: Tx,
    auth: AuthContext,
    req: AuthedRequest,
    action: string,
    entityType: string,
    entityId: string | null,
    metadata: Record<string, unknown> = {},
  ) {
    return writeAudit(tx, {
      institutionId: auth.institutionId,
      actorUserId: auth.userId,
      action,
      entityType,
      entityId,
      metadata,
      ipAddress: req.ip ?? null,
    });
  }
}
