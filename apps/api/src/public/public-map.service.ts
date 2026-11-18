import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { withTenant, type Db } from '@sesizo/db';
import type { ReportStatus } from '@sesizo/shared';
import { sql } from 'drizzle-orm';
import { DB } from '../tokens.js';
import type { PublicInstitution } from './public.service.js';

/** Câte puncte trimitem cel mult pe hartă (cele mai noi). */
export const PUBLIC_MAP_LIMIT = 1000;
const OPEN_STATUSES: ReportStatus[] = ['validated', 'assigned', 'in_progress'];

export type PublicState = 'open' | 'resolved';

export interface PublicStats {
  /** Ultimele 30 de zile: primite, rezolvate (oricând primite) și câte dintre cele primite sunt deja rezolvate. */
  last30Days: { received: number; resolved: number; receivedResolved: number };
  /** Timpul mediu de rezolvare în ultimele 90 de zile (zile), sau null fără date. */
  avgResolutionDays: number | null;
  recentResolved: Array<{
    code: string;
    title: string;
    category: string;
    resolvedAt: string;
    /** În câte zile a fost rezolvată. */
    days: number;
  }>;
}

export interface PublicMapFilters {
  categoryId?: string | undefined;
  state: PublicState | 'all';
  days: number;
}

/**
 * O sesizare pe harta publică. Doar ce am decis să fie public:
 * fără poze, fără textul și adresa cetățeanului, fără date de contact.
 */
export interface PublicReport {
  code: string;
  title: string;
  category: { id: string; name: string };
  status: ReportStatus;
  state: PublicState;
  /** Coordonate rotunjite la 4 zecimale (~10 m). */
  lat: number;
  lng: number;
  createdAt: string;
  supporters: number;
}

// Doar sesizări publicate (validate de operator), neîmbinate, nici respinse sau redirecționate.
const PUBLIC_WHERE = sql`r.is_public AND r.duplicate_of IS NULL AND r.status IN ('validated','assigned','in_progress','resolved','closed')`;

@Injectable()
export class PublicMapService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async list(inst: PublicInstitution, f: PublicMapFilters): Promise<PublicReport[]> {
    const rows = await withTenant(this.db, inst.institutionId, (tx) =>
      tx.execute<Row>(sql`
        ${SELECT}
        WHERE r.institution_id = ${inst.institutionId}
          AND ${PUBLIC_WHERE}
          AND r.created_at > now() - make_interval(days => ${f.days})
          ${f.categoryId ? sql`AND r.category_id = ${f.categoryId}` : sql``}
          ${
            f.state === 'open'
              ? sql`AND r.status IN ('validated','assigned','in_progress')`
              : f.state === 'resolved'
                ? sql`AND r.status IN ('resolved','closed')`
                : sql``
          }
        ORDER BY r.created_at DESC
        LIMIT ${PUBLIC_MAP_LIMIT}
      `),
    );
    return rows.map(toPublic);
  }

  /**
   * Cifrele de pe pagina primăriei (ultimele 30 de zile: o lună calendaristică ar arăta 0 la început de lună) și ultimele
   * sesizări publice rezolvate. Doar cifre agregate și informații publice.
   */
  async stats(inst: PublicInstitution): Promise<PublicStats> {
    return withTenant(this.db, inst.institutionId, async (tx) => {
      const since = sql`(now() - interval '30 days')`;
      // Fără sesizările neconfirmate (în așteptare sau respinse automat): pot fi false.
      const confirmed = sql`(r.email_confirmed_at IS NOT NULL OR r.status NOT IN ('new', 'rejected'))`;
      const [totals] = await tx.execute<{
        received: number;
        resolved: number;
        received_resolved: number;
        avg_days: number | null;
      }>(sql`
        WITH fr AS (
          SELECT report_id, min(created_at) AS resolved_at FROM report_status_history
          WHERE to_status = 'resolved' AND institution_id = ${inst.institutionId}
          GROUP BY report_id
        )
        SELECT
          count(*) FILTER (WHERE r.created_at >= ${since} AND ${confirmed})::int AS received,
          count(*) FILTER (WHERE fr.resolved_at >= ${since})::int AS resolved,
          count(*) FILTER (WHERE r.created_at >= ${since} AND ${confirmed}
            AND r.status IN ('resolved', 'closed'))::int AS received_resolved,
          round((avg(extract(epoch FROM fr.resolved_at - r.created_at) / 86400)
            FILTER (WHERE fr.resolved_at > now() - interval '90 days'))::numeric, 1)::float AS avg_days
        FROM reports r LEFT JOIN fr ON fr.report_id = r.id
        WHERE r.institution_id = ${inst.institutionId} AND r.duplicate_of IS NULL
      `);
      const recent = await tx.execute<{
        code: string;
        title: string | null;
        category: string;
        created_at: Date;
        resolved_at: Date;
      }>(sql`
        SELECT r.code, r.title, c.name AS category, r.created_at, h.resolved_at
        FROM reports r
        JOIN categories c ON c.id = r.category_id AND c.institution_id = r.institution_id
        JOIN LATERAL (
          SELECT max(created_at) AS resolved_at FROM report_status_history
          WHERE report_id = r.id AND institution_id = r.institution_id AND to_status = 'resolved'
        ) h ON h.resolved_at IS NOT NULL
        WHERE r.institution_id = ${inst.institutionId}
          AND ${PUBLIC_WHERE}
          AND r.status IN ('resolved','closed')
        ORDER BY h.resolved_at DESC
        LIMIT 5
      `);
      return {
        last30Days: {
          received: totals?.received ?? 0,
          resolved: totals?.resolved ?? 0,
          receivedResolved: totals?.received_resolved ?? 0,
        },
        avgResolutionDays: totals?.avg_days ?? null,
        recentResolved: recent.map((r) => ({
          code: r.code,
          title: r.title ?? r.category,
          category: r.category,
          resolvedAt: new Date(r.resolved_at).toISOString(),
          days: Math.max(
            0,
            Math.round(
              (new Date(r.resolved_at).getTime() - new Date(r.created_at).getTime()) / 86_400_000,
            ),
          ),
        })),
      };
    });
  }

  /** O singură sesizare publică (pentru pagina „Mă afectează și pe mine”). */
  async one(inst: PublicInstitution, code: string): Promise<PublicReport> {
    const [row] = await withTenant(this.db, inst.institutionId, (tx) =>
      tx.execute<Row>(sql`
        ${SELECT}
        WHERE r.institution_id = ${inst.institutionId}
          AND r.code = ${code.toUpperCase()}
          AND ${PUBLIC_WHERE}
      `),
    );
    if (!row) {
      throw new NotFoundException({ code: 'not_found', message: 'Sesizarea nu a fost găsită.' });
    }
    return toPublic(row);
  }
}

type Row = {
  code: string;
  title: string | null;
  category_id: string;
  category: string;
  status: ReportStatus;
  lat: number;
  lng: number;
  created_at: Date;
  supporters: number;
};

const SELECT = sql`
  SELECT r.code, r.title, c.id AS category_id, c.name AS category, r.status,
    round(ST_Y(r.location)::numeric, 4)::float AS lat,
    round(ST_X(r.location)::numeric, 4)::float AS lng,
    r.created_at,
    (SELECT count(*)::int FROM report_supporters s
      WHERE s.report_id = r.id AND s.institution_id = r.institution_id) AS supporters
  FROM reports r
  JOIN categories c ON c.id = r.category_id AND c.institution_id = r.institution_id`;

function toPublic(r: Row): PublicReport {
  return {
    code: r.code,
    // Titlul pus de operator; altfel doar categoria (niciodată textul cetățeanului).
    title: r.title ?? r.category,
    category: { id: r.category_id, name: r.category },
    status: r.status,
    state: OPEN_STATUSES.includes(r.status) ? 'open' : 'resolved',
    lat: r.lat,
    lng: r.lng,
    createdAt: new Date(r.created_at).toISOString(),
    supporters: r.supporters,
  };
}
