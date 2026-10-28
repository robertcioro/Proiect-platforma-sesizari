import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Db } from '@sesizo/db';
import { sql } from 'drizzle-orm';
import { Public } from './auth/decorators.js';
import { DB } from './tokens.js';

@Public()
@SkipThrottle()
@Controller('health')
export class HealthController {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Serverul API răspunde (folosit de Docker ca să știe că pornirea s-a terminat). */
  @Get()
  check() {
    return { status: 'ok' };
  }

  /** Totul e gata de lucru: și baza de date răspunde (supraveghere, verificarea după publicare). */
  @Get('ready')
  async ready() {
    try {
      await this.db.execute(sql`select 1`);
      return { status: 'ok', database: 'ok' };
    } catch {
      throw new ServiceUnavailableException({ status: 'error', database: 'unavailable' });
    }
  }
}
