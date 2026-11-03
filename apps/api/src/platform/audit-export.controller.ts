import {
  Body,
  Controller,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import { schema, switchTenant, withTenant, type Db } from '@sesizo/db';
import { PLATFORM_INSTITUTION_ID } from '@sesizo/shared';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  AuditExportBody,
  collectAuditExport,
  type AuditExportFilter,
} from '../admin/audit-export.js';
import { writeAudit } from '../audit.js';
import type { AuthContext, AuthedRequest } from '../auth/auth.types.js';
import { CurrentAuth, Roles } from '../auth/decorators.js';
import { RequireRecentAuth } from '../auth/recent-auth.guard.js';
import { SecurityAlerts } from '../auth/security-alerts.service.js';
import { DB } from '../tokens.js';
import { requirePlatform } from './platform-common.js';

const { users, institutions } = schema;

/**
 * Proprietarul platformei descarcă jurnalul de audit al oricărei instituții (sau pe cel al
 * platformei), de exemplu la o neînțelegere cu un utilizator. Cere confirmarea identității;
 * descărcarea apare în jurnalul instituției și în cel al platformei, iar adminii instituției
 * primesc un email.
 */
@Roles('super_admin')
@Controller('platform/institutions/:id/audit')
export class PlatformAuditExportController {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly alerts: SecurityAlerts,
  ) {}

  @RequireRecentAuth()
  @Post('export')
  @HttpCode(200)
  async export(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: AuditExportBody }) body: AuditExportFilter,
    @Req() req: AuthedRequest,
  ) {
    requirePlatform(auth);
    const ownJournal = id === PLATFORM_INSTITUTION_ID;
    const result = await withTenant(this.db, PLATFORM_INSTITUTION_ID, async (tx) => {
      const [me] = await tx
        .select({ name: users.name, email: users.email })
        .from(users)
        .where(and(eq(users.id, auth.userId), eq(users.institutionId, PLATFORM_INSTITUTION_ID)));
      const by = me ? `${me.name} <${me.email}>` : 'Echipa platformei';

      await switchTenant(tx, id);
      const [inst] = await tx
        .select({ name: institutions.name })
        .from(institutions)
        .where(eq(institutions.id, id));
      if (!inst) throw new NotFoundException({ code: 'not_found', message: 'Nu există.' });
      const data = await collectAuditExport(tx, id, body);
      if (!ownJournal) {
        // În jurnalul instituției: adminii ei văd cine a descărcat jurnalul și ce perioadă.
        await writeAudit(tx, {
          institutionId: id,
          actorUserId: null,
          action: 'audit.exported',
          entityType: 'institution',
          entityId: id,
          metadata: { by, ...body, rows: data.rows.length },
          ipAddress: req.ip ?? null,
        });
        await switchTenant(tx, PLATFORM_INSTITUTION_ID);
      }
      await writeAudit(tx, {
        institutionId: PLATFORM_INSTITUTION_ID,
        actorUserId: auth.userId,
        action: 'platform.audit_exported',
        entityType: 'institution',
        entityId: id,
        metadata: { ...body, rows: data.rows.length },
        ipAddress: req.ip ?? null,
      });
      return { by: me?.name ?? 'Echipa platformei', institution: inst.name, data };
    });
    if (!ownJournal) await this.alerts.auditExported(id, result.by);
    return {
      institution: result.institution,
      exportedAt: new Date(),
      filter: body,
      ...result.data,
    };
  }
}
