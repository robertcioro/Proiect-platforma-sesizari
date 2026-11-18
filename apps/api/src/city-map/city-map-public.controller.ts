import { Controller, Get, NotFoundException, Param, Res } from '@nestjs/common';
import { schema, withTenant, type Db } from '@sesizo/db';
import { and, desc, eq, inArray } from 'drizzle-orm';
import type { Response } from 'express';
import { Inject } from '@nestjs/common';
import { z } from 'zod';
import { Public } from '../auth/decorators.js';
import { RequiresFeature } from '../features/feature.guard.js';
import { PublicService } from '../public/public.service.js';
import { DB } from '../tokens.js';
import { publicView } from './map-items.js';

const { mapItems } = schema;
const SlugParam = z.string().regex(/^[a-z0-9-]{1,60}$/);
const NOT_FOUND = () =>
  new NotFoundException({ code: 'not_found', message: 'Punctul nu a fost găsit pe hartă.' });

/**
 * Harta orașului pentru cetățeni: doar punctele publice, în plan sau în desfășurare (cele
 * încheiate dispar de pe hartă, dar pagina lor rămâne, cu „Încheiat”). Fără date personale.
 */
@Public()
@RequiresFeature('cityMap')
@Controller('public/institutions/:slug/city-map')
export class CityMapPublicController {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly institutions: PublicService,
  ) {}

  @Get()
  async list(
    @Param('slug', { schema: SlugParam }) slug: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Cache-Control', 'public, max-age=60');
    const inst = await this.institutions.findInstitution(slug);
    const rows = await withTenant(this.db, inst.institutionId, (tx) =>
      tx
        .select()
        .from(mapItems)
        .where(
          and(
            eq(mapItems.institutionId, inst.institutionId),
            eq(mapItems.isPublic, true),
            inArray(mapItems.status, ['planned', 'active']),
          ),
        )
        .orderBy(desc(mapItems.updatedAt))
        .limit(1000),
    );
    return rows.map(publicView);
  }

  @Get(':id')
  async one(
    @Param('slug', { schema: SlugParam }) slug: string,
    @Param('id', { schema: z.uuid() }) id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Cache-Control', 'public, max-age=60');
    const inst = await this.institutions.findInstitution(slug);
    const [row] = await withTenant(this.db, inst.institutionId, (tx) =>
      tx
        .select()
        .from(mapItems)
        .where(
          and(
            eq(mapItems.institutionId, inst.institutionId),
            eq(mapItems.id, id),
            eq(mapItems.isPublic, true),
          ),
        ),
    );
    if (!row) throw NOT_FOUND();
    return publicView(row);
  }
}
