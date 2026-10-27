import { Controller, Get, Inject } from '@nestjs/common';
import { schema, withTenant, type Db } from '@sesizo/db';
import type { StaffRole } from '@sesizo/shared';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { AuthContext } from '../auth/auth.types.js';
import { CurrentAuth, Roles } from '../auth/decorators.js';
import { DB } from '../tokens.js';
import { readFeatures } from '../features/features.service.js';

const { users, responseTemplates } = schema;

/** Liste de lucru pentru operator: persoane cărora li se poate aloca o sesizare, răspunsuri-șablon. */
@Roles('operator', 'admin')
@Controller()
export class StaffController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get('staff')
  staff(@CurrentAuth() auth: AuthContext) {
    return withTenant(this.db, auth.institutionId, async (tx) => {
      // Echipa din teren oprită de platformă: executanții nu mai primesc lucrări.
      const { fieldTeam } = await readFeatures(tx, auth.institutionId);
      const roles: StaffRole[] = fieldTeam
        ? ['operator', 'field_worker', 'admin']
        : ['operator', 'admin'];
      return tx
        .select({ id: users.id, name: users.name, role: users.role })
        .from(users)
        .where(
          and(
            eq(users.institutionId, auth.institutionId),
            eq(users.isActive, true),
            // Contul de suport al platformei nu primește lucrări.
            eq(users.isSupport, false),
            inArray(users.role, roles),
          ),
        )
        .orderBy(asc(users.name));
    });
  }

  @Get('response-templates')
  templates(@CurrentAuth() auth: AuthContext) {
    return withTenant(this.db, auth.institutionId, (tx) =>
      tx
        .select({
          id: responseTemplates.id,
          title: responseTemplates.title,
          body: responseTemplates.body,
        })
        .from(responseTemplates)
        .where(
          and(
            eq(responseTemplates.institutionId, auth.institutionId),
            eq(responseTemplates.isActive, true),
          ),
        )
        .orderBy(asc(responseTemplates.position), asc(responseTemplates.title)),
    );
  }
}
