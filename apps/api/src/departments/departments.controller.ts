import { Body, Controller, Get, Inject, Post, Req } from '@nestjs/common';
import { schema, withTenant, type Db } from '@sesizo/db';
import { asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { writeAudit } from '../audit.js';
import type { AuthContext, AuthedRequest } from '../auth/auth.types.js';
import { CurrentAuth, Roles } from '../auth/decorators.js';
import { DB } from '../tokens.js';

const { departments } = schema;

const CreateDepartmentBody = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.email().max(254).optional(),
});

// Prima resursă protejată: arată tiparul pentru restul API-ului.
// - accesul la date doar prin withTenant (RLS);
// - plus filtru explicit pe institution_id (apărare dublă);
// - permisiuni pe rol cu @Roles.
@Controller('departments')
export class DepartmentsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get()
  list(@CurrentAuth() auth: AuthContext) {
    return withTenant(this.db, auth.institutionId, (tx) =>
      tx
        .select({ id: departments.id, name: departments.name, email: departments.email })
        .from(departments)
        .where(eq(departments.institutionId, auth.institutionId))
        .orderBy(asc(departments.name)),
    );
  }

  @Roles('admin')
  @Post()
  create(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: CreateDepartmentBody }) body: z.infer<typeof CreateDepartmentBody>,
    @Req() req: AuthedRequest,
  ) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      const [created] = await tx
        .insert(departments)
        .values({ institutionId: auth.institutionId, name: body.name, email: body.email ?? null })
        .returning({ id: departments.id, name: departments.name, email: departments.email });
      await writeAudit(tx, {
        institutionId: auth.institutionId,
        actorUserId: auth.userId,
        action: 'department.created',
        entityType: 'department',
        entityId: created!.id,
        ipAddress: req.ip ?? null,
      });
      return created;
    });
  }
}
