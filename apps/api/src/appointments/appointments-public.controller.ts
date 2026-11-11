import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { SkipThrottle, ThrottlerGuard } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { Public } from '../auth/decorators.js';
import { RequiresFeature } from '../features/feature.guard.js';
import { AntiSpamService } from '../public/antispam.service.js';
import { PublicService } from '../public/public.service.js';
import { SEALED_TOKEN } from '../public/sealed-token.js';
import { AppointmentsPublicService } from './appointments-public.service.js';

const SlugParam = z.string().regex(/^[a-z0-9-]{1,60}$/);
const TokenParam = z.string().regex(SEALED_TOKEN);
const optionalText = (max: number) =>
  z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.string().trim().max(max).optional(),
  );

const SlotsQuery = z.object({
  from: z.iso.date().optional(),
  days: z.coerce.number().int().min(1).max(14).default(7),
});

const BookBody = z.object({
  serviceId: z.uuid(),
  startsAt: z.iso.datetime({ offset: true }).transform((s) => new Date(s)),
  name: z.string().trim().min(2).max(120),
  email: z.email().max(254),
  phone: optionalText(30).refine((p) => p === undefined || /^[0-9 +().-]{6,30}$/.test(p), {
    message: 'Numărul de telefon nu pare corect.',
  }),
  note: optionalText(500),
  altcha: z.string().max(10_000),
  // Câmp ascuns: oamenii nu-l văd, roboții îl completează.
  website: z.string().max(200).optional(),
});

const RescheduleBody = z.object({
  startsAt: z.iso.datetime({ offset: true }).transform((s) => new Date(s)),
});

/** Programări online pentru cetățeni (fără cont). Funcția oprită → 404. */
@Public()
@RequiresFeature('appointments')
@Controller('public/institutions/:slug/appointments')
export class AppointmentsPublicController {
  constructor(
    private readonly service: AppointmentsPublicService,
    private readonly institutions: PublicService,
    private readonly antispam: AntiSpamService,
  ) {}

  @Get('services')
  async services(@Param('slug', { schema: SlugParam }) slug: string) {
    return this.service.services(await this.institutions.findInstitution(slug));
  }

  @Get('services/:id/slots')
  async slots(
    @Param('slug', { schema: SlugParam }) slug: string,
    @Param('id', { schema: z.uuid() }) id: string,
    @Query({ schema: SlotsQuery }) q: z.infer<typeof SlotsQuery>,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Cache-Control', 'no-store');
    const inst = await this.institutions.findInstitution(slug);
    return this.service.slots(inst, id, q.from, q.days);
  }

  /** Rezervarea (anti-spam + limita pe oră de pe aceeași adresă IP, ca la sesizări). */
  @UseGuards(ThrottlerGuard)
  @SkipThrottle({ auth: true, verify: true })
  @Post()
  @HttpCode(201)
  async book(
    @Param('slug', { schema: SlugParam }) slug: string,
    @Body({ schema: BookBody }) body: z.infer<typeof BookBody>,
    @Req() req: Request,
  ) {
    const inst = await this.institutions.findInstitution(slug);
    if (body.website?.trim()) {
      await this.antispam.requireHuman(undefined);
    }
    await this.antispam.requireHuman(body.altcha);
    return this.service.book(inst, body, req.ip ?? null);
  }

  @UseGuards(ThrottlerGuard)
  @SkipThrottle({ auth: true, reports: true })
  @Post('confirm/:token')
  @HttpCode(200)
  async confirm(
    @Param('slug', { schema: SlugParam }) slug: string,
    @Param('token', { schema: TokenParam }) token: string,
    @Req() req: Request,
  ) {
    const inst = await this.institutions.findInstitution(slug);
    return this.service.confirm(inst, token, req.ip ?? null);
  }

  @Get('manage/:token')
  async details(
    @Param('slug', { schema: SlugParam }) slug: string,
    @Param('token', { schema: TokenParam }) token: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    // Date personale: nu se păstrează în cache-uri intermediare.
    res.setHeader('Cache-Control', 'private, no-store');
    const inst = await this.institutions.findInstitution(slug);
    return this.service.details(inst, token);
  }

  @UseGuards(ThrottlerGuard)
  @SkipThrottle({ auth: true, reports: true })
  @Post('manage/:token/cancel')
  @HttpCode(200)
  async cancel(
    @Param('slug', { schema: SlugParam }) slug: string,
    @Param('token', { schema: TokenParam }) token: string,
    @Req() req: Request,
  ) {
    const inst = await this.institutions.findInstitution(slug);
    return this.service.cancel(inst, token, req.ip ?? null);
  }

  @UseGuards(ThrottlerGuard)
  @SkipThrottle({ auth: true, reports: true })
  @Post('manage/:token/reschedule')
  @HttpCode(200)
  async reschedule(
    @Param('slug', { schema: SlugParam }) slug: string,
    @Param('token', { schema: TokenParam }) token: string,
    @Body({ schema: RescheduleBody }) body: z.infer<typeof RescheduleBody>,
    @Req() req: Request,
  ) {
    const inst = await this.institutions.findInstitution(slug);
    return this.service.reschedule(inst, token, body.startsAt, req.ip ?? null);
  }
}
