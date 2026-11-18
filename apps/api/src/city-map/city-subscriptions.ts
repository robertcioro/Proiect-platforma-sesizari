import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { schema, withTenant, type Db, type Tx } from '@sesizo/db';
import { and, count, eq, gt, isNull, lt, lte, or, sql } from 'drizzle-orm';
import { writeAudit } from '../audit.js';
import type { AppConfig } from '../config.js';
import { readFeatures } from '../features/features.service.js';
import { cityConfirmMessage, cityUpdateMessage } from '../mail/emails.js';
import { Notifier } from '../mail/notifier.js';
import type { PublicInstitution } from '../public/public.service.js';
import { openToken, sealToken } from '../public/sealed-token.js';
import { CONFIG, DB } from '../tokens.js';

const { citySubscriptions: subs, mapItems } = schema;

/** Cât ține o abonare și câte poate avea același email la o primărie. */
export const SUBSCRIPTION_DAYS = 365;
export const MAX_SUBSCRIPTIONS_PER_EMAIL = 3;
const PENDING_MS = 24 * 3_600_000;
const RESEND_MS = 10 * 60_000;
/** Ce e „nou”: punctele publicate sau schimbate în ultimele 2 zile; „încheiat”: în ultimele 2 zile. */
const RECENT = sql`interval '2 days'`;

const KIND_LABEL: Record<string, string> = {
  outage: 'Avarie',
  announcement: 'Anunț',
  works: 'Lucrare',
  investment: 'Investiție',
  event: 'Eveniment',
  place: 'Obiectiv',
};
const LINK_INVALID = () =>
  new NotFoundException({
    code: 'link_invalid',
    message: 'Linkul nu mai este valabil. Te poți abona din nou de pe harta orașului.',
  });

// Din interogarea directă, datele pot veni ca text: le transformăm în Date.
const when = (d: Date | string) =>
  new Intl.DateTimeFormat('ro-RO', {
    timeZone: 'Europe/Bucharest',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(d));

export interface SubscribeInput {
  email: string;
  lat: number;
  lng: number;
  radiusMeters: number;
  kinds: string[];
}

/**
 * „Anunță-mă” pe harta orașului: abonarea (confirmată din email), renunțarea și trimiterea
 * emailurilor din lucrarea automată. Răspunsul la abonare e mereu același (nu dezvăluie nimic).
 */
@Injectable()
export class CitySubscriptionsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly notifier: Notifier,
  ) {}

  token(kind: 'confirm' | 'leave', institutionId: string, id: string) {
    return sealToken(
      { k: kind === 'confirm' ? 'sc' : 'sl', i: institutionId, s: id },
      this.config.cityKey,
      kind === 'confirm' ? PENDING_MS : (SUBSCRIPTION_DAYS + 30) * 86_400_000,
    );
  }

  private parse(token: string, kind: 'confirm' | 'leave', institutionId: string) {
    const p = openToken(token, this.config.cityKey);
    if (!p || p.k !== (kind === 'confirm' ? 'sc' : 'sl') || p.i !== institutionId) return null;
    return typeof p.s === 'string' ? p.s : null;
  }

  private url(inst: { slug: string }, kind: 'confirm' | 'leave', token: string) {
    return `${this.config.publicBaseUrl}/${inst.slug}/harta/anunta/${kind === 'confirm' ? 'confirma' : 'renunta'}/${token}`;
  }

  async subscribe(inst: PublicInstitution, input: SubscribeInput, ip: string | null) {
    const email = input.email.trim().toLowerCase();
    const kinds = [...new Set(input.kinds)];
    if (kinds.length === 0) {
      throw new BadRequestException({ code: 'invalid', message: 'Alege cel puțin un tip.' });
    }
    const now = new Date();
    const created = await withTenant(this.db, inst.institutionId, async (tx) => {
      const mine = and(
        eq(subs.institutionId, inst.institutionId),
        sql`lower(${subs.email}) = ${email}`,
        gt(subs.expiresAt, now),
      );
      const [recent] = await tx
        .select({ n: count() })
        .from(subs)
        .where(
          and(
            mine,
            isNull(subs.confirmedAt),
            gt(subs.createdAt, new Date(now.getTime() - RESEND_MS)),
          ),
        );
      // Anti-spam: o confirmare la 10 minute pentru aceeași adresă.
      if ((recent?.n ?? 0) > 0) return null;
      const [{ n } = { n: 0 }] = await tx.select({ n: count() }).from(subs).where(mine);
      if (n >= MAX_SUBSCRIPTIONS_PER_EMAIL) return null;
      const [row] = await tx
        .insert(subs)
        .values({
          institutionId: inst.institutionId,
          email,
          location: { x: input.lng, y: input.lat },
          radiusMeters: input.radiusMeters,
          kinds,
          expiresAt: new Date(now.getTime() + SUBSCRIPTION_DAYS * 86_400_000),
        })
        .returning({ id: subs.id });
      await writeAudit(tx, {
        institutionId: inst.institutionId,
        action: 'city_subscription.created',
        entityType: 'city_subscription',
        entityId: row!.id,
        metadata: { kinds, radiusMeters: input.radiusMeters },
        ipAddress: ip,
      });
      return row!.id;
    });
    if (created) {
      await this.notifier.send(
        {
          institutionId: inst.institutionId,
          reportId: null,
          kind: 'city_subscription_confirm',
          dedupeKey: `city-sub:${created}:confirm`,
        },
        cityConfirmMessage({
          to: email,
          institution: inst.name,
          product: this.config.productName,
          area:
            input.radiusMeters >= 1000
              ? `${(input.radiusMeters / 1000).toLocaleString('ro-RO')} km în jurul locului ales`
              : `${input.radiusMeters} m în jurul locului ales`,
          kinds: kinds.map((k) => KIND_LABEL[k]!.toLowerCase()).join(', '),
          confirmUrl: this.url(inst, 'confirm', this.token('confirm', inst.institutionId, created)),
          leaveUrl: this.url(inst, 'leave', this.token('leave', inst.institutionId, created)),
        }),
      );
    }
    return { ok: true, days: SUBSCRIPTION_DAYS };
  }

  async confirm(inst: PublicInstitution, token: string, ip: string | null) {
    const id = this.parse(token, 'confirm', inst.institutionId);
    if (!id) throw LINK_INVALID();
    return withTenant(this.db, inst.institutionId, async (tx) => {
      const [row] = await tx
        .select()
        .from(subs)
        .where(and(eq(subs.institutionId, inst.institutionId), eq(subs.id, id)))
        .for('update');
      if (!row || row.expiresAt <= new Date()) throw LINK_INVALID();
      if (!row.confirmedAt) {
        await tx.update(subs).set({ confirmedAt: new Date() }).where(eq(subs.id, id));
        await writeAudit(tx, {
          institutionId: inst.institutionId,
          action: 'city_subscription.confirmed',
          entityType: 'city_subscription',
          entityId: id,
          ipAddress: ip,
        });
      }
      return { kinds: row.kinds, radiusMeters: row.radiusMeters, expiresAt: row.expiresAt };
    });
  }

  async leave(inst: PublicInstitution, token: string, ip: string | null) {
    const id = this.parse(token, 'leave', inst.institutionId);
    if (!id) throw LINK_INVALID();
    await withTenant(this.db, inst.institutionId, async (tx) => {
      const deleted = await tx
        .delete(subs)
        .where(and(eq(subs.institutionId, inst.institutionId), eq(subs.id, id)))
        .returning({ id: subs.id });
      if (deleted.length) {
        await writeAudit(tx, {
          institutionId: inst.institutionId,
          action: 'city_subscription.left',
          entityType: 'city_subscription',
          entityId: id,
          ipAddress: ip,
        });
      }
    });
    return { ok: true };
  }

  /**
   * Lucrarea automată (pentru o instituție): șterge abonările expirate sau neconfirmate la timp și
   * trimite emailurile „nou” și „încheiat” pentru punctele publice din zona fiecărei abonări.
   * Fiecare email are cheia lui (punct, abonare, eveniment): nu pleacă de două ori.
   */
  async run(institutionId: string, now = new Date()): Promise<number> {
    const due = await withTenant(this.db, institutionId, async (tx) => {
      await tx
        .delete(subs)
        .where(
          and(
            eq(subs.institutionId, institutionId),
            or(
              lte(subs.expiresAt, now),
              and(
                isNull(subs.confirmedAt),
                lt(subs.createdAt, new Date(now.getTime() - PENDING_MS)),
              ),
            ),
          ),
        );
      // Funcția oprită: doar curățenia (abonările vechi nu rămân), fără emailuri.
      if (!(await readFeatures(tx, institutionId)).cityMap) return null;
      const [inst] = await tx
        .select({ slug: schema.institutions.slug, name: schema.institutions.name })
        .from(schema.institutions)
        .where(eq(schema.institutions.id, institutionId));
      return { inst: inst!, rows: await this.matches(tx, institutionId) };
    });
    if (!due) return 0;
    let sent = 0;
    for (const r of due.rows) {
      const event = r.status === 'done' ? 'done' : 'new';
      const key = `city:${r.item_id}:${r.sub_id}:${event}`;
      if (await this.notifier.wasSent(institutionId, key)) continue;
      // „Încheiat” doar pentru cine a primit și „nou” (altfel ar afla de o avarie deja trecută).
      if (
        event === 'done' &&
        !(await this.notifier.wasSent(institutionId, `city:${r.item_id}:${r.sub_id}:new`))
      ) {
        continue;
      }
      const ok = await this.notifier.send(
        {
          institutionId,
          reportId: null,
          kind: `city_${event}`,
          dedupeKey: key,
        },
        cityUpdateMessage({
          to: r.email,
          institution: due.inst.name,
          product: this.config.productName,
          event,
          kind: KIND_LABEL[r.kind] ?? r.kind,
          title: r.title,
          description: r.description,
          address: r.address,
          period: r.ends_at
            ? `${when(r.starts_at)} – ${when(r.ends_at)}`
            : `din ${when(r.starts_at)}`,
          itemUrl: `${this.config.publicBaseUrl}/${due.inst.slug}/harta/punct/${r.item_id}`,
          leaveUrl: this.url(due.inst, 'leave', this.token('leave', institutionId, r.sub_id)),
        }),
      );
      if (ok) sent++;
    }
    return sent;
  }

  /** Perechile (punct public recent, abonare confirmată) care se ating: zonele se suprapun. */
  private matches(tx: Tx, institutionId: string) {
    return tx.execute<{
      item_id: string;
      sub_id: string;
      email: string;
      kind: string;
      status: string;
      title: string;
      description: string | null;
      address: string | null;
      starts_at: Date;
      ends_at: Date | null;
    }>(sql`
      SELECT i.id AS item_id, s.id AS sub_id, s.email, i.kind, i.status, i.title, i.description,
        i.address, i.starts_at, i.ends_at
      FROM ${mapItems} i
      JOIN ${subs} s ON s.institution_id = i.institution_id
        AND i.kind::text = ANY (s.kinds)
        AND s.confirmed_at IS NOT NULL
        AND ST_DWithin(i.location::geography, s.location::geography,
          s.radius_meters + coalesce(i.radius_meters, 0))
      WHERE i.institution_id = ${institutionId}
        AND i.is_public
        AND i.updated_at > now() - ${RECENT}
        AND i.updated_at >= s.confirmed_at - interval '1 minute'
      ORDER BY i.updated_at
      LIMIT 5000
    `);
  }
}

/** Pentru dreptul de acces și de ștergere: abonările unui email. */
export async function exportCitySubscriptions(tx: Tx, institutionId: string, email: string) {
  return tx
    .select({
      radiusMeters: subs.radiusMeters,
      kinds: subs.kinds,
      createdAt: subs.createdAt,
      confirmedAt: subs.confirmedAt,
      expiresAt: subs.expiresAt,
    })
    .from(subs)
    .where(and(eq(subs.institutionId, institutionId), sql`lower(${subs.email}) = ${email}`));
}

export async function eraseCitySubscriptions(tx: Tx, institutionId: string, email: string) {
  await tx
    .delete(subs)
    .where(and(eq(subs.institutionId, institutionId), sql`lower(${subs.email}) = ${email}`));
}
