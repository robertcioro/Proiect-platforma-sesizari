import { Inject, Injectable } from '@nestjs/common';
import { schema, withTenant, type Db } from '@sesizo/db';
import { CLOSED_REPORT_STATUSES } from '@sesizo/shared';
import { and, asc, count, eq, gt, lte, notInArray, sql } from 'drizzle-orm';
import type { AppConfig } from '../config.js';
import { dailyDigestMessage, deadlineAlertMessage, type DeadlineItem } from '../mail/emails.js';
import { Notifier } from '../mail/notifier.js';
import { CONFIG, DB } from '../tokens.js';
import { notPendingConfirmation } from '../reports/unconfirmed.js';

const { reports, categories, departments, users, deadlineAlerts, dailyDigests, institutions } =
  schema;

const DUE_SOON_HOURS = 24;
const DIGEST_MAX_ITEMS = 50;

/** Ziua curentă și ora în România. */
export function romaniaNow(now = new Date()): { day: string; hour: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Bucharest',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return { day: `${get('year')}-${get('month')}-${get('day')}`, hour: Number(get('hour')) };
}

/**
 * Alertele de termen și rezumatul zilnic.
 * - cu o zi înainte de termen: departamentul alocat și responsabilul (sau adminii, dacă nu e alocată);
 * - la depășire: aceleași persoane, plus adminii;
 * - zilnic, de la ora DIGEST_HOUR: rezumatul sesizărilor depășite, către admini.
 * Fiecare alertă se „rezervă” în baza de date înainte de trimitere: nu pleacă niciodată de două ori.
 */
@Injectable()
export class DeadlinesService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly notifier: Notifier,
  ) {}

  private reportUrl(id: string) {
    return `${this.config.staffBaseUrl}/?id=${id}`;
  }

  async runAlerts(institutionId: string): Promise<{ dueSoon: number; overdue: number }> {
    const result = { dueSoon: 0, overdue: 0 };
    for (const kind of ['due_soon', 'overdue'] as const) {
      const toSend = await withTenant(this.db, institutionId, async (tx) => {
        const window =
          kind === 'due_soon'
            ? and(
                gt(reports.dueAt, sql`now()`),
                lte(reports.dueAt, sql`now() + make_interval(hours => ${DUE_SOON_HOURS})`),
              )
            : lte(reports.dueAt, sql`now()`);

        const candidates = await tx
          .select({
            id: reports.id,
            code: reports.code,
            title: reports.title,
            description: reports.description,
            category: categories.name,
            dueAt: reports.dueAt,
            departmentEmail: departments.email,
            assigneeEmail: users.email,
          })
          .from(reports)
          .innerJoin(categories, eq(categories.id, reports.categoryId))
          .leftJoin(departments, eq(departments.id, reports.departmentId))
          .leftJoin(users, and(eq(users.id, reports.assigneeId), eq(users.isActive, true)))
          .where(
            and(
              eq(reports.institutionId, institutionId),
              notInArray(reports.status, [...CLOSED_REPORT_STATUSES]),
              notPendingConfirmation,
              window,
              sql`NOT EXISTS (SELECT 1 FROM ${deadlineAlerts} a
                    WHERE a.report_id = ${reports.id} AND a.kind = ${kind} AND a.due_at = ${reports.dueAt})`,
            ),
          )
          .orderBy(asc(reports.dueAt))
          .limit(200);
        if (candidates.length === 0) return [];

        const admins = await tx
          .select({ email: users.email })
          .from(users)
          .where(
            and(
              eq(users.institutionId, institutionId),
              eq(users.role, 'admin'),
              eq(users.isActive, true),
              // Contul de suport al platformei nu primește emailuri.
              eq(users.isSupport, false),
            ),
          );

        const out: Array<{ reportId: string; item: DeadlineItem; recipients: string[] }> = [];
        for (const c of candidates) {
          // Rezervăm alerta (o singură dată, chiar dacă rulează două servere în paralel).
          const claimed = await tx
            .insert(deadlineAlerts)
            .values({ institutionId, reportId: c.id, kind, dueAt: c.dueAt })
            .onConflictDoNothing()
            .returning({ id: deadlineAlerts.id });
          if (claimed.length === 0) continue;

          const recipients = new Set<string>();
          if (c.departmentEmail) recipients.add(c.departmentEmail.toLowerCase());
          if (c.assigneeEmail) recipients.add(c.assigneeEmail.toLowerCase());
          if (kind === 'overdue' || recipients.size === 0) {
            for (const a of admins) recipients.add(a.email.toLowerCase());
          }
          out.push({
            reportId: c.id,
            recipients: [...recipients],
            item: {
              code: c.code,
              title: c.title ?? c.description?.split('\n')[0]?.slice(0, 80) ?? c.category,
              category: c.category,
              dueAt: c.dueAt,
              url: this.reportUrl(c.id),
            },
          });
        }
        return out;
      });

      // Trimiterea după confirmarea tranzacției (o eroare la email se retrimite automat).
      for (const a of toSend) {
        for (const to of a.recipients) {
          await this.notifier.send(
            { institutionId, reportId: a.reportId, kind: `deadline_${kind}` },
            deadlineAlertMessage({ to, kind, item: a.item, product: this.config.productName }),
          );
        }
        result[kind === 'due_soon' ? 'dueSoon' : 'overdue'] += 1;
      }
    }
    return result;
  }

  /** Rezumatul zilnic: o dată pe zi (ora din România ≥ DIGEST_HOUR), doar dacă există depășiri. */
  async runDailyDigest(institutionId: string, now = new Date()): Promise<boolean> {
    const { day, hour } = romaniaNow(now);
    if (hour < this.config.jobs.digestHour) return false;

    const prepared = await withTenant(this.db, institutionId, async (tx) => {
      const claimed = await tx
        .insert(dailyDigests)
        .values({ institutionId, day })
        .onConflictDoNothing()
        .returning({ day: dailyDigests.day });
      if (claimed.length === 0) return null;

      const open = and(
        eq(reports.institutionId, institutionId),
        notInArray(reports.status, [...CLOSED_REPORT_STATUSES]),
        notPendingConfirmation,
        lte(reports.dueAt, sql`now()`),
      );
      const [{ total } = { total: 0 }] = await tx
        .select({ total: count() })
        .from(reports)
        .where(open);
      if (total === 0) return null;

      const rows = await tx
        .select({
          id: reports.id,
          code: reports.code,
          title: reports.title,
          description: reports.description,
          category: categories.name,
          dueAt: reports.dueAt,
        })
        .from(reports)
        .innerJoin(categories, eq(categories.id, reports.categoryId))
        .where(open)
        .orderBy(asc(reports.dueAt))
        .limit(DIGEST_MAX_ITEMS);
      const [inst] = await tx
        .select({ name: institutions.name })
        .from(institutions)
        .where(eq(institutions.id, institutionId));
      const admins = await tx
        .select({ email: users.email })
        .from(users)
        .where(
          and(
            eq(users.institutionId, institutionId),
            eq(users.role, 'admin'),
            eq(users.isActive, true),
            // Contul de suport al platformei nu primește emailuri.
            eq(users.isSupport, false),
          ),
        );
      return {
        institution: inst!.name,
        total,
        admins: admins.map((a) => a.email),
        items: rows.map((r) => ({
          code: r.code,
          title: r.title ?? r.description?.split('\n')[0]?.slice(0, 80) ?? r.category,
          category: r.category,
          dueAt: r.dueAt,
          url: this.reportUrl(r.id),
        })),
      };
    });
    if (!prepared) return false;

    for (const to of prepared.admins) {
      await this.notifier.send(
        { institutionId, reportId: null, kind: 'daily_digest' },
        dailyDigestMessage({
          to,
          institution: prepared.institution,
          items: prepared.items,
          total: prepared.total,
          product: this.config.productName,
          panelUrl: `${this.config.staffBaseUrl}/?filtru=depasit`,
        }),
      );
    }
    return true;
  }
}
