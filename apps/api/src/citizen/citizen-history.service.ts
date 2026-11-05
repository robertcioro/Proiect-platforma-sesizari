import { Inject, Injectable } from '@nestjs/common';
import type { Db } from '@sesizo/db';
import { formatRegistration, type ReportStatus } from '@sesizo/shared';
import { sql } from 'drizzle-orm';
import type { AppConfig } from '../config.js';
import { makeTrackingToken } from '../public/tracking.js';
import { CONFIG, DB } from '../tokens.js';
import type { CitizenContext } from './citizen-auth.service.js';
import { itemPoints, progressFor, type PointsFacts } from './points.js';

/** Un rând din citizen_history (funcția din baza de date, la toate primăriile). */
export type HistoryRow = {
  role: 'reporter' | 'supporter';
  institution_slug: string;
  institution_name: string;
  report_id: string;
  code: string;
  registration_number: number | null;
  registration_date: string | null;
  category: string;
  title: string | null;
  address_text: string | null;
  status: ReportStatus;
  created_at: string | Date;
  due_at: string | Date;
  was_validated: boolean;
  was_resolved: boolean;
  gave_feedback: boolean;
  supporters: number;
};

export interface HistoryItem {
  role: 'reporter' | 'supporter';
  institution: { slug: string; name: string };
  code: string;
  registration: string | null;
  category: string;
  title: string | null;
  address: string | null;
  status: ReportStatus;
  createdAt: string;
  dueAt: string;
  /** Linkul de urmărire (autor sau susținător, ca în emailuri). */
  trackingToken: string;
  /** Punctele primite pentru această sesizare (vezi points.ts). */
  points: number;
  /** Încă se pot primi puncte (sesizarea nu e închisă). */
  pending: boolean;
}

const iso = (d: string | Date) => new Date(d).toISOString();

function facts(r: HistoryRow): PointsFacts {
  return {
    role: r.role,
    institution: r.institution_name,
    createdAt: iso(r.created_at),
    wasValidated: r.was_validated,
    wasResolved: r.was_resolved,
    gaveFeedback: r.gave_feedback,
    supporters: r.supporters,
  };
}

/** Istoricul contului de cetățean: sesizările trimise și susținute, la toate primăriile. */
@Injectable()
export class CitizenHistoryService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  async rows(ctx: CitizenContext): Promise<HistoryRow[]> {
    return this.db.execute<HistoryRow>(sql`select * from citizen_history(${ctx.accountId})`);
  }

  async history(ctx: CitizenContext): Promise<HistoryItem[]> {
    return (await this.rows(ctx)).map((r) => this.item(r));
  }

  /** Puncte, nivel, insigne și „Impactul tău”. */
  async progress(ctx: CitizenContext) {
    return progressFor((await this.rows(ctx)).map(facts));
  }

  item(r: HistoryRow): HistoryItem {
    return {
      role: r.role,
      institution: { slug: r.institution_slug, name: r.institution_name },
      code: r.code,
      registration:
        r.registration_number !== null && r.registration_date !== null
          ? formatRegistration(r.registration_number, String(r.registration_date).slice(0, 10))
          : null,
      category: r.category,
      title: r.title,
      address: r.address_text,
      status: r.status,
      createdAt: iso(r.created_at),
      dueAt: iso(r.due_at),
      trackingToken: makeTrackingToken(r.report_id, this.config.trackingKey, r.role),
      points: itemPoints(facts(r)),
      pending: !['resolved', 'rejected', 'redirected', 'closed'].includes(r.status),
    };
  }
}
