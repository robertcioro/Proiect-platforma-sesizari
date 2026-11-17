import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { schema, withTenant, type Db } from '@sesizo/db';
import { PLATFORM_INSTITUTION_ID } from '@sesizo/shared';
import { and, count, eq, isNotNull } from 'drizzle-orm';
import type { AppConfig } from '../config.js';
import { simpleMessage } from '../mail/emails.js';
import { Notifier } from '../mail/notifier.js';
import { CONFIG, DB } from '../tokens.js';
import type { RequestMeta } from './auth.service.js';

const { knownDevices, users } = schema;

/** Cookie-ul care recunoaște browserul (un cod aleator; în bază stă doar amprenta lui). */
export const DEVICE_COOKIE = 'did';
/** Cât ține cookie-ul (browserele nu păstrează mai mult de 400 de zile). */
export const DEVICE_COOKIE_DAYS = 400;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

interface Person {
  email: string;
  name: string;
}

const when = (d: Date) =>
  new Intl.DateTimeFormat('ro-RO', {
    timeZone: 'Europe/Bucharest',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);

/** „Chrome pe Windows”, „Safari pe iPhone” etc. (doar pentru oameni, nu pentru decizii). */
export function deviceLabel(userAgent: string | undefined): string {
  const ua = userAgent ?? '';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\//.test(ua)
      ? 'Opera'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Chrome\//.test(ua)
          ? 'Chrome'
          : /Safari\//.test(ua)
            ? 'Safari'
            : 'un browser necunoscut';
  const os = /iPhone/.test(ua)
    ? 'iPhone'
    : /iPad/.test(ua)
      ? 'iPad'
      : /Android/.test(ua)
        ? 'Android'
        : /Windows/.test(ua)
          ? 'Windows'
          : /Mac OS X|Macintosh/.test(ua)
            ? 'macOS'
            : /Linux/.test(ua)
              ? 'Linux'
              : null;
  return os ? `${browser} pe ${os}` : browser;
}

/**
 * Alertele de securitate pe email: intrare de pe un dispozitiv nou, cont blocat, chei de securitate
 * adăugate sau șterse, modul suport (către adminii instituției) și acțiunile importante ale
 * platformei (către toți proprietarii ei). Persoana află imediat dacă altcineva îi folosește contul.
 * Nu aruncă niciodată (Notifier înregistrează și retrimite emailurile eșuate).
 */
@Injectable()
export class SecurityAlerts {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly notifier: Notifier,
  ) {}

  /**
   * După o intrare reușită (cu 2FA): recunoaște browserul după cookie. Un browser nou se reține
   * și, dacă persoana mai intrase înainte de pe alt dispozitiv, primește o alertă. Întoarce codul
   * care se pune (din nou) în cookie.
   */
  async afterLogin(
    who: { userId: string; institutionId: string },
    cookieToken: unknown,
    meta: RequestMeta,
  ): Promise<string> {
    const token =
      typeof cookieToken === 'string' && TOKEN.test(cookieToken)
        ? cookieToken
        : randomBytes(32).toString('base64url');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const label = deviceLabel(meta.userAgent);
    const outcome = await withTenant(this.db, who.institutionId, async (tx) => {
      const mine = and(
        eq(knownDevices.userId, who.userId),
        eq(knownDevices.institutionId, who.institutionId),
      );
      const [u] = await tx
        .select({ email: users.email, name: users.name, role: users.role })
        .from(users)
        .where(and(eq(users.id, who.userId), eq(users.institutionId, who.institutionId)));
      const seen = await tx
        .update(knownDevices)
        .set({ lastSeenAt: new Date() })
        .where(and(mine, eq(knownDevices.tokenHash, tokenHash)))
        .returning({ id: knownDevices.id });
      if (seen.length) return u ? { ...u, newDevice: false, first: false } : null;
      const [before] = await tx.select({ n: count() }).from(knownDevices).where(mine);
      const added = await tx
        .insert(knownDevices)
        .values({ institutionId: who.institutionId, userId: who.userId, tokenHash, label })
        .onConflictDoNothing()
        .returning({ id: knownDevices.id });
      return u ? { ...u, newDevice: added.length > 0, first: (before?.n ?? 0) === 0 } : null;
    });
    if (!outcome) return token;
    const where = `${label}, pe ${when(new Date())}${meta.ip ? `, de la adresa IP ${meta.ip}` : ''}`;
    if (outcome.role === 'super_admin') {
      // Proprietarii platformei: email la FIECARE intrare (o intrare străină se vede imediat).
      await this.toPlatformOwners(
        outcome.newDevice && !outcome.first
          ? 'Intrare nouă într-un cont de proprietar al platformei'
          : 'Intrare în contul de proprietar al platformei',
        [
          `Cont: ${outcome.name} (${outcome.email}).`,
          outcome.newDevice && !outcome.first
            ? `Cineva a intrat de pe un dispozitiv NOU: ${where}.`
            : `Cineva a intrat de pe ${outcome.first ? 'primul dispozitiv al contului' : 'un dispozitiv cunoscut'}: ${where}.`,
          'Dacă ai fost tu, nu trebuie să faci nimic.',
          'Dacă nu ai fost tu: intră imediat, schimbă parola din „Contul meu”, verifică cheile de securitate și anunță ceilalți proprietari.',
        ],
      );
    } else if (outcome.newDevice && !outcome.first) {
      // Ceilalți: doar de pe un dispozitiv nou (prima intrare nu e nimic neobișnuit).
      await this.send(who.institutionId, 'security_new_device', outcome, {
        subject: 'Intrare nouă în contul tău',
        paragraphs: [
          `Bună, ${outcome.name},`,
          `Cineva a intrat în contul ${outcome.email} de pe un dispozitiv nou: ${where}.`,
          'Dacă ai fost tu, nu trebuie să faci nimic.',
          'Dacă nu ai fost tu: schimbă imediat parola din „Contul meu” și anunță administratorul.',
        ],
      });
    }
    return token;
  }

  /** Contul a fost blocat temporar după prea multe încercări greșite. */
  async accountLocked(institutionId: string, person: Person) {
    await this.send(institutionId, 'security_locked', person, {
      subject: 'Contul tău a fost blocat temporar',
      paragraphs: [
        `Bună, ${person.name},`,
        `Au fost prea multe încercări greșite de intrare în contul tău, așa că l-am blocat pentru ${this.config.lockoutMinutes} minute (${when(new Date())}).`,
        'Dacă nu ai încercat tu să intri, cineva îți poate cunoaște parola: după deblocare, schimbă-o din „Contul meu” și anunță administratorul.',
      ],
    });
  }

  /** Cineva a intrat cu un cod de recuperare (persoana trebuie să afle: poate nu a fost ea). */
  async recoveryCodeUsed(who: { userId: string; institutionId: string }, remaining: number) {
    const person = await this.person(who);
    if (!person) return;
    await this.send(who.institutionId, 'security_recovery_used', person, {
      subject: 'Ai intrat cu un cod de recuperare',
      paragraphs: [
        `Bună, ${person.name},`,
        `Cineva a intrat în contul ${person.email} cu un cod de recuperare (${when(new Date())}). Mai ai ${remaining} ${remaining === 1 ? 'cod' : 'coduri'}.`,
        remaining <= 2
          ? 'Îți rămân puține coduri: generează unele noi din „Contul meu”.'
          : 'Codurile rămase le găsești pe foaia sau în fișierul în care le-ai păstrat.',
        'Dacă nu ai fost tu: schimbă imediat parola din „Contul meu”, generează coduri noi și anunță administratorul.',
      ],
    });
  }

  /** Codurile de recuperare au fost înlocuite cu unele noi. */
  async recoveryCodesRegenerated(who: { userId: string; institutionId: string }) {
    const person = await this.person(who);
    if (!person) return;
    await this.send(who.institutionId, 'security_recovery_regenerated', person, {
      subject: 'Coduri de recuperare noi',
      paragraphs: [
        `Bună, ${person.name},`,
        `Au fost generate coduri de recuperare noi pentru contul ${person.email} (${when(new Date())}). Cele vechi nu mai merg.`,
        'Dacă nu ai fost tu, schimbă imediat parola și anunță administratorul.',
      ],
    });
  }

  /** O cheie de securitate a fost adăugată sau ștearsă. */
  async passkeyChanged(
    who: { userId: string; institutionId: string },
    change: 'added' | 'removed',
    name: string,
  ) {
    const person = await this.person(who);
    if (!person) return;
    const paragraphs = [
      change === 'added'
        ? `A fost adăugată cheia de securitate „${name}” la contul ${person.email} (${when(new Date())}).`
        : `A fost ștearsă cheia de securitate „${name}” din contul ${person.email} (${when(new Date())}).`,
      'Dacă nu ai fost tu, schimbă imediat parola și anunță administratorul.',
    ];
    if (person.role === 'super_admin') {
      await this.toPlatformOwners('Cheile de securitate ale unui proprietar s-au schimbat', [
        `Cont: ${person.name}.`,
        ...paragraphs,
      ]);
      return;
    }
    await this.send(who.institutionId, 'security_passkey', person, {
      subject: change === 'added' ? 'Cheie de securitate adăugată' : 'Cheie de securitate ștearsă',
      paragraphs: [`Bună, ${person.name},`, ...paragraphs],
    });
  }

  /** Proprietarul platformei a intrat în panoul instituției (modul suport): află adminii ei. */
  async supportStarted(institutionId: string, by: string, reason: string, minutes: number) {
    const admins = await withTenant(this.db, institutionId, (tx) =>
      tx
        .select({ email: users.email, name: users.name })
        .from(users)
        .where(
          and(
            eq(users.institutionId, institutionId),
            eq(users.role, 'admin'),
            eq(users.isActive, true),
            isNotNull(users.passwordHash),
          ),
        ),
    ).catch(() => []);
    for (const a of admins) {
      await this.send(institutionId, 'security_support', a, {
        subject: 'Echipa platformei a intrat în panoul instituției (mod suport)',
        paragraphs: [
          `Bună, ${a.name},`,
          `${by}, din echipa platformei, a intrat în panoul instituției în modul suport, pe ${when(new Date())}, pentru cel mult ${minutes} de minute.`,
          `Motivul declarat: „${reason}”.`,
          'Tot ce face în acest timp apare în Setări → Jurnal. Dacă nu ați cerut ajutor, răspundeți la acest email sau anunțați echipa platformei.',
        ],
      });
    }
  }

  /** Proprietarul platformei a descărcat jurnalul instituției: adminii ei află (transparență). */
  async auditExported(institutionId: string, by: string) {
    const admins = await withTenant(this.db, institutionId, (tx) =>
      tx
        .select({ email: users.email, name: users.name })
        .from(users)
        .where(
          and(
            eq(users.institutionId, institutionId),
            eq(users.role, 'admin'),
            eq(users.isActive, true),
            isNotNull(users.passwordHash),
          ),
        ),
    ).catch(() => []);
    for (const a of admins) {
      await this.send(institutionId, 'security_audit_export', a, {
        subject: 'Echipa platformei a descărcat jurnalul de audit al instituției',
        paragraphs: [
          `Bună, ${a.name},`,
          `${by}, din echipa platformei, a descărcat jurnalul de audit al instituției pe ${when(new Date())}.`,
          'Descărcarea apare și în Setări → Jurnal. Dacă nu știți de ce s-a făcut, răspundeți la acest email sau anunțați echipa platformei.',
        ],
      });
    }
  }

  /**
   * O acțiune importantă a unui proprietar asupra unei instituții (creare, lansare, suspendare,
   * funcții, admin nou): află toți proprietarii platformei, inclusiv cel care a făcut-o.
   */
  async platformAction(actorUserId: string, institutionId: string, what: string) {
    try {
      const [actor] = await withTenant(this.db, PLATFORM_INSTITUTION_ID, (tx) =>
        tx
          .select({ name: users.name })
          .from(users)
          .where(and(eq(users.id, actorUserId), eq(users.institutionId, PLATFORM_INSTITUTION_ID))),
      );
      const [inst] = await withTenant(this.db, institutionId, (tx) =>
        tx
          .select({ name: schema.institutions.name })
          .from(schema.institutions)
          .where(eq(schema.institutions.id, institutionId)),
      );
      const institution = inst?.name ?? 'o instituție';
      await this.toPlatformOwners(`Platformă: ${what} – ${institution}`, [
        `${actor?.name ?? 'Un proprietar al platformei'}: ${what} – ${institution}, pe ${when(new Date())}.`,
      ]);
    } catch {
      // Alertele nu opresc acțiunea (care a reușit deja).
    }
  }

  private async toPlatformOwners(subject: string, paragraphs: string[]) {
    const owners = await withTenant(this.db, PLATFORM_INSTITUTION_ID, (tx) =>
      tx
        .select({ email: users.email, name: users.name })
        .from(users)
        .where(
          and(
            eq(users.institutionId, PLATFORM_INSTITUTION_ID),
            eq(users.role, 'super_admin'),
            eq(users.isActive, true),
            isNotNull(users.passwordHash),
          ),
        ),
    ).catch(() => []);
    for (const o of owners) {
      await this.send(PLATFORM_INSTITUTION_ID, 'security_platform', o, {
        subject,
        paragraphs: [
          ...paragraphs,
          'Dacă nu recunoașteți acțiunea, schimbați parola și verificați Platformă → Sistem și jurnalul.',
        ],
      });
    }
  }

  private async person(who: { userId: string; institutionId: string }) {
    const [u] = await withTenant(this.db, who.institutionId, (tx) =>
      tx
        .select({ email: users.email, name: users.name, role: users.role })
        .from(users)
        .where(and(eq(users.id, who.userId), eq(users.institutionId, who.institutionId))),
    ).catch(() => []);
    return u ?? null;
  }

  private async send(
    institutionId: string,
    kind: string,
    to: Person,
    message: { subject: string; paragraphs: string[] },
  ) {
    await this.notifier.send(
      { institutionId, reportId: null, kind },
      simpleMessage({
        to: to.email,
        subject: message.subject,
        paragraphs: message.paragraphs,
        product: this.config.productName,
        link: { url: `${this.config.staffBaseUrl}/cont`, label: 'Deschide „Contul meu”' },
      }),
    );
  }
}
