import {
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
} from '@nestjs/common';
import { schema, switchTenant, withTenant, type Db } from '@sesizo/db';
import { PLATFORM_INSTITUTION_ID, type ReportStatus, type StaffRole } from '@sesizo/shared';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { newInvitation } from '../admin/invitations.js';
import { writeAudit } from '../audit.js';
import type { AuthContext, AuthedRequest } from '../auth/auth.types.js';
import { CurrentAuth, Roles } from '../auth/decorators.js';
import type { AppConfig } from '../config.js';
import { invitationMessage } from '../mail/emails.js';
import { Notifier } from '../mail/notifier.js';
import { CONFIG, DB } from '../tokens.js';
import { requirePlatform } from './platform-common.js';

const SearchQuery = z.object({ q: z.string().trim().min(2).max(100) });
const PER_KIND = 8;

/** Text de căutat în siguranță: % și _ nu mai au sens special în LIKE. */
function likePattern(q: string) {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

export interface SearchResult {
  institutions: Array<{
    id: string;
    name: string;
    slug: string;
    state: 'active' | 'draft' | 'suspended';
  }>;
  people: Array<{
    id: string;
    institutionId: string;
    institution: string;
    name: string;
    email: string;
    role: StaffRole;
    pending: boolean;
  }>;
  reports: Array<{
    institutionId: string;
    institution: string;
    code: string;
    status: ReportStatus;
    category: string;
  }>;
}

/**
 * Căutarea rapidă a proprietarului platformei (Ctrl+K): instituții, oameni (nume sau email),
 * sesizări (număr). Fiecare instituție e citită în contextul ei. Fără date ale cetățenilor:
 * la sesizări doar numărul, categoria și starea.
 */
@Roles('super_admin')
@Controller('platform')
export class PlatformSearchController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly notifier: Notifier,
  ) {}

  @Get('search')
  search(
    @CurrentAuth() auth: AuthContext,
    @Query({ schema: SearchQuery }) query: z.infer<typeof SearchQuery>,
  ): Promise<SearchResult> {
    requirePlatform(auth);
    const pattern = likePattern(query.q);
    const code = query.q.toUpperCase();
    return withTenant(this.db, PLATFORM_INSTITUTION_ID, async (tx) => {
      const list = await tx.execute<{
        id: string;
        slug: string;
        name: string;
        suspended_at: Date | null;
      }>(sql`select id, slug, name, suspended_at from platform_list_institutions()`);
      const out: SearchResult = { institutions: [], people: [], reports: [] };
      for (const inst of list) {
        await switchTenant(tx, inst.id);
        const [i] = await tx
          .select({ launchedAt: schema.institutions.launchedAt })
          .from(schema.institutions)
          .where(eq(schema.institutions.id, inst.id));
        if (`${inst.name} ${inst.slug}`.toLowerCase().includes(query.q.toLowerCase())) {
          out.institutions.push({
            id: inst.id,
            name: inst.name,
            slug: inst.slug,
            state: inst.suspended_at ? 'suspended' : i?.launchedAt ? 'active' : 'draft',
          });
        }
        if (out.people.length < PER_KIND) {
          const people = await tx.execute<{
            id: string;
            name: string;
            email: string;
            role: StaffRole;
            pending: boolean;
          }>(sql`
            SELECT id, name, email, role, password_hash IS NULL AS pending FROM users
            WHERE institution_id = ${inst.id} AND NOT is_support AND is_active
              AND (name ILIKE ${pattern} OR email ILIKE ${pattern})
            ORDER BY name LIMIT ${PER_KIND}
          `);
          out.people.push(
            ...people.map((p) => ({ ...p, institutionId: inst.id, institution: inst.name })),
          );
        }
        if (/^SZ-\d{4}-\d{1,6}$/.test(code) && out.reports.length < PER_KIND) {
          const reports = await tx.execute<{
            code: string;
            status: ReportStatus;
            category: string;
          }>(sql`
            SELECT r.code, r.status, c.name AS category
            FROM reports r JOIN categories c ON c.id = r.category_id
            WHERE r.institution_id = ${inst.id} AND r.code LIKE ${`${code}%`}
            ORDER BY r.code LIMIT ${PER_KIND}
          `);
          out.reports.push(
            ...reports.map((r) => ({ ...r, institutionId: inst.id, institution: inst.name })),
          );
        }
      }
      return {
        institutions: out.institutions.slice(0, PER_KIND),
        people: out.people.slice(0, PER_KIND),
        reports: out.reports.slice(0, PER_KIND),
      };
    });
  }

  /** „Retrimite invitația” din căutare (persoana nu și-a ales încă parola). */
  @Post('institutions/:id/users/:userId/resend-invitation')
  @HttpCode(200)
  async resend(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: z.uuid() }) id: string,
    @Param('userId', { schema: z.uuid() }) userId: string,
    @Req() req: AuthedRequest,
  ) {
    requirePlatform(auth);
    if (id === PLATFORM_INSTITUTION_ID) throw new NotFoundException();
    const r = await withTenant(this.db, id, async (tx) => {
      const [u] = await tx
        .select({
          name: schema.users.name,
          email: schema.users.email,
          hasPassword: sql<boolean>`${schema.users.passwordHash} IS NOT NULL`,
          isSupport: schema.users.isSupport,
          institution: schema.institutions.name,
          launchedAt: schema.institutions.launchedAt,
        })
        .from(schema.users)
        .innerJoin(schema.institutions, eq(schema.institutions.id, schema.users.institutionId))
        .where(and(eq(schema.users.id, userId), eq(schema.users.institutionId, id)));
      if (!u || u.isSupport)
        throw new NotFoundException({ code: 'not_found', message: 'Nu există.' });
      if (u.hasPassword) {
        throw new ConflictException({
          code: 'already_active',
          message: 'Persoana și-a ales deja parola; nu mai are nevoie de invitație.',
        });
      }
      // Înainte de lansare, invitațiile pleacă toate odată, la „Lansează”.
      if (!u.launchedAt) {
        throw new ConflictException({
          code: 'not_launched',
          message: 'Instituția nu a fost lansată încă.',
        });
      }
      const token = await newInvitation(tx, { institutionId: id, userId, createdBy: auth.userId });
      await writeAudit(tx, {
        institutionId: id,
        actorUserId: auth.userId,
        action: 'user.invitation_resent',
        entityType: 'user',
        entityId: userId,
        metadata: { by: 'platform' },
        ipAddress: req.ip ?? null,
      });
      return { ...u, token };
    });
    await this.notifier.send(
      { institutionId: id, reportId: null, kind: 'user_invitation' },
      invitationMessage({
        to: r.email,
        name: r.name,
        institution: r.institution,
        url: `${this.config.staffBaseUrl}/invitatie/${r.token}`,
        product: this.config.productName,
      }),
    );
    return { status: 'ok' };
  }
}
