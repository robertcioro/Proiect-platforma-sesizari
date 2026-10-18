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
