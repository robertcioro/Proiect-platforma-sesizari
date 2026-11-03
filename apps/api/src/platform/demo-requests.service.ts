import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { schema, withTenant, type Db } from '@sesizo/db';
import { PLATFORM_INSTITUTION_ID } from '@sesizo/shared';
import { and, desc, eq, isNotNull, isNull } from 'drizzle-orm';
import { writeAudit } from '../audit.js';
import type { AppConfig } from '../config.js';
import { simpleMessage } from '../mail/emails.js';
import { Notifier } from '../mail/notifier.js';
import { CONFIG, DB } from '../tokens.js';

const { demoRequests, users } = schema;

export const ORG_TYPES = ['public', 'association', 'business', 'other'] as const;
export type OrgType = (typeof ORG_TYPES)[number];

const ORG_TYPE_LABELS: Record<OrgType, string> = {
  public: 'Primărie / instituție publică',
  association: 'Asociație de proprietari / administrare',
  business: 'Afacere privată',
  other: 'Altceva',
};

export interface NewDemoRequest {
  name: string;
  organization: string;
  orgType: OrgType;
  email: string;
  phone?: string;
  message?: string;
}

/** Cererile de demonstrație din site-ul de prezentare: salvare, email către proprietari, listă. */
@Injectable()
export class DemoRequestsService {
  private readonly logger = new Logger('DemoRequests');

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly notifier: Notifier,
  ) {}

  async create(input: NewDemoRequest): Promise<void> {
    const now = new Date();
    await withTenant(this.db, PLATFORM_INSTITUTION_ID, (tx) =>
      tx.insert(demoRequests).values({
        institutionId: PLATFORM_INSTITUTION_ID,
        name: input.name,
        organization: input.organization,
        orgType: input.orgType,
        email: input.email,
        phone: input.phone ?? null,
        message: input.message ?? null,
        consentAt: now,
      }),
    );
    // Emailul pleacă după salvare (în afara tranzacției); dacă eșuează, cererea rămâne în panou.
    await this.notifyOwners(input).catch((e) =>
      this.logger.error(`Emailul cererii de demonstrație: ${(e as Error).message}`),
    );
  }

  private async notifyOwners(r: NewDemoRequest) {
    const owners = await withTenant(this.db, PLATFORM_INSTITUTION_ID, (tx) =>
      tx
        .select({ email: users.email })
        .from(users)
        .where(
          and(
            eq(users.institutionId, PLATFORM_INSTITUTION_ID),
            eq(users.role, 'super_admin'),
            eq(users.isActive, true),
            isNotNull(users.passwordHash),
          ),
        ),
    );
    for (const o of owners) {
      await this.notifier.send(
        { institutionId: PLATFORM_INSTITUTION_ID, reportId: null, kind: 'demo_request' },
        simpleMessage({
          to: o.email,
          subject: `Cerere de demonstrație: ${r.organization}`,
          paragraphs: [
            'O cerere nouă de demonstrație, din formularul site-ului de prezentare:',
            [
              `Nume: ${r.name}`,
              `Organizație: ${r.organization}`,
              `Tip: ${ORG_TYPE_LABELS[r.orgType]}`,
              `Email: ${r.email}`,
              `Telefon: ${r.phone ?? '–'}`,
            ].join('\n'),
            ...(r.message ? [`Mesaj:\n${r.message}`] : []),
          ],
          product: this.config.productName,
          link: {
            url: `${this.config.staffBaseUrl}/platforma/cereri`,
            label: 'Deschide cererile de demonstrație',
          },
        }),
      );
    }
  }

  list() {
    return withTenant(this.db, PLATFORM_INSTITUTION_ID, (tx) =>
      tx
        .select({
          id: demoRequests.id,
          name: demoRequests.name,
          organization: demoRequests.organization,
          orgType: demoRequests.orgType,
          email: demoRequests.email,
          phone: demoRequests.phone,
          message: demoRequests.message,
          createdAt: demoRequests.createdAt,
          handledAt: demoRequests.handledAt,
        })
        .from(demoRequests)
        .where(eq(demoRequests.institutionId, PLATFORM_INSTITUTION_ID))
        .orderBy(desc(demoRequests.createdAt))
        .limit(200),
    );
  }

  async markHandled(id: string, actorUserId: string, ipAddress: string | null) {
    await withTenant(this.db, PLATFORM_INSTITUTION_ID, async (tx) => {
      const [row] = await tx
        .update(demoRequests)
        .set({ handledAt: new Date(), handledBy: actorUserId })
        .where(
          and(
            eq(demoRequests.institutionId, PLATFORM_INSTITUTION_ID),
            eq(demoRequests.id, id),
            isNull(demoRequests.handledAt),
          ),
        )
        .returning({ id: demoRequests.id });
      if (!row) throw new NotFoundException();
      await writeAudit(tx, {
        institutionId: PLATFORM_INSTITUTION_ID,
        actorUserId,
        action: 'platform.demo_request_handled',
        entityType: 'demo_request',
        entityId: id,
        ipAddress,
      });
    });
  }
}
