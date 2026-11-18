import {
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { SkipThrottle, ThrottlerGuard } from '@nestjs/throttler';
import { schema, withTenant, type Db } from '@sesizo/db';
import { and, desc, eq, inArray } from 'drizzle-orm';
import type { Request, Response } from 'express';
import { Inject } from '@nestjs/common';
import { z } from 'zod';
import { Public } from '../auth/decorators.js';
import { RequiresFeature } from '../features/feature.guard.js';
import { PublicService } from '../public/public.service.js';
import { DB } from '../tokens.js';
import { AntiSpamService } from '../public/antispam.service.js';
import { SEALED_TOKEN } from '../public/sealed-token.js';
import { CitySubscriptionsService } from './city-subscriptions.js';
import { publicView } from './map-items.js';

const { mapItems } = schema;
const SlugParam = z.string().regex(/^[a-z0-9-]{1,60}$/);
const TokenParam = z.string().regex(SEALED_TOKEN);
const SubscribeBody = z.object({
  email: z.email().max(254),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  radiusMeters: z.number().int().min(100).max(10_000),
  kinds: z.array(z.enum(schema.MAP_ITEM_KINDS)).min(1).max(6),
  altcha: z.string().max(10_000),
  // Câmp ascuns: oamenii nu-l văd, roboții îl completează.
  website: z.string().max(200).optional(),
});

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
    private readonly subscriptions: CitySubscriptionsService,
    private readonly antispam: AntiSpamService,
  ) {}

  /** „Anunță-mă” pentru o zonă (anti-spam și limita pe IP, ca la sesizări). */
  @UseGuards(ThrottlerGuard)
  @SkipThrottle({ auth: true, verify: true })
  @Post('subscriptions')
  @HttpCode(202)
  async subscribe(
    @Param('slug', { schema: SlugParam }) slug: string,
    @Body({ schema: SubscribeBody }) body: z.infer<typeof SubscribeBody>,
    @Req() req: Request,
  ) {
    const inst = await this.institutions.findInstitution(slug);
    if (body.website?.trim()) await this.antispam.requireHuman(undefined);
    await this.antispam.requireHuman(body.altcha);
    return this.subscriptions.subscribe(inst, body, req.ip ?? null);
  }

  @UseGuards(ThrottlerGuard)
  @SkipThrottle({ auth: true, reports: true })
  @Post('subscriptions/confirm/:token')
  @HttpCode(200)
  async confirmSubscription(
    @Param('slug', { schema: SlugParam }) slug: string,
    @Param('token', { schema: TokenParam }) token: string,
    @Req() req: Request,
  ) {
    const inst = await this.institutions.findInstitution(slug);
    return this.subscriptions.confirm(inst, token, req.ip ?? null);
  }

  @UseGuards(ThrottlerGuard)
  @SkipThrottle({ auth: true, reports: true })
  @Post('subscriptions/leave/:token')
  @HttpCode(200)
  async leaveSubscription(
    @Param('slug', { schema: SlugParam }) slug: string,
    @Param('token', { schema: TokenParam }) token: string,
    @Req() req: Request,
  ) {
    const inst = await this.institutions.findInstitution(slug);
    return this.subscriptions.leave(inst, token, req.ip ?? null);
  }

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
