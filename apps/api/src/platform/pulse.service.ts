import { Inject, Injectable, Logger } from '@nestjs/common';
import { withTenant, type Db } from '@sesizo/db';
import { sql } from 'drizzle-orm';
import { Subject } from 'rxjs';
import { DB } from '../tokens.js';
import type { PulseEvent } from './platform-stats.service.js';

/**
 * „Pulsul platformei”: evenimente în timp real pentru tabloul proprietarului platformei
 * (sesizare primită / rezolvată). Doar categoria, instituția, ora și locul rotunjit (~100 m).
 * Ține evenimentele în memoria acestui server: cu mai multe servere, e nevoie de Redis.
 */
@Injectable()
export class PulseService {
  private readonly logger = new Logger(PulseService.name);
  readonly events$ = new Subject<PulseEvent>();

  constructor(@Inject(DB) private readonly db: Db) {}

  /** Anunță o sesizare (în fundal: o eroare aici nu afectează acțiunea care a produs-o). */
  report(institutionId: string, reportId: string, kind: PulseEvent['kind']): void {
    if (!this.events$.observed) return;
    void this.load(institutionId, reportId, kind)
      .then((e) => e && this.events$.next(e))
      .catch((err: Error) => this.logger.warn(`Pulsul: ${err.message}`));
  }

  private async load(institutionId: string, reportId: string, kind: PulseEvent['kind']) {
    const [row] = await withTenant(this.db, institutionId, (tx) =>
      tx.execute<{ institution: string; category: string; lat: number; lng: number }>(sql`
        SELECT i.name AS institution, c.name AS category,
          round(ST_Y(r.location)::numeric, 3)::float AS lat,
          round(ST_X(r.location)::numeric, 3)::float AS lng
        FROM reports r
        JOIN categories c ON c.id = r.category_id
        JOIN institutions i ON i.id = r.institution_id
        WHERE r.id = ${reportId} AND r.institution_id = ${institutionId}
      `),
    );
    if (!row) return null;
    return { kind, ...row, at: new Date().toISOString() } satisfies PulseEvent;
  }
}
