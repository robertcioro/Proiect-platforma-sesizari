import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { SkipThrottle, ThrottlerGuard } from '@nestjs/throttler';
import { z } from 'zod';
import type { AuthContext, AuthedRequest } from '../auth/auth.types.js';
import { CurrentAuth, Public, Roles } from '../auth/decorators.js';
import { AntiSpamService } from '../public/antispam.service.js';
import { DemoRequestsService, ORG_TYPES } from './demo-requests.service.js';
import { requirePlatform } from './platform-common.js';

// Câmpurile de un rând nu au voie să conțină salturi de rând (ajung în subiectul emailului).
const oneLine = (max: number) =>
  z
    .string()
    .trim()
    .min(2)
    .max(max)
    .regex(/^[^\r\n]*$/);
const emptyToUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);

const DemoRequestBody = z.object({
  name: oneLine(120),
  organization: oneLine(160),
  orgType: z.enum(ORG_TYPES),
  email: z.email().max(254),
  phone: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .trim()
      .regex(/^\+?[0-9 ().-]{6,30}$/)
      .optional(),
  ),
  message: z.preprocess(emptyToUndefined, z.string().trim().max(2000).optional()),
  // Bifa „Am citit politica de confidențialitate”: fără ea, cererea nu se salvează.
  consent: z.literal(true),
  altcha: z.string().max(10_000),
  // Câmp ascuns în formular: oamenii nu-l văd, roboții îl completează.
  website: z.string().max(200).optional(),
});

/** Formularul „Cere o demonstrație” de pe site-ul de prezentare: fără cont, cu anti-spam. */
@Public()
@Controller('public/demo-requests')
export class DemoRequestsPublicController {
  constructor(
    private readonly service: DemoRequestsService,
    private readonly antispam: AntiSpamService,
  ) {}

  @UseGuards(ThrottlerGuard)
  @SkipThrottle({ auth: true, reports: true })
  @Post()
  @HttpCode(202)
  async create(@Body({ schema: DemoRequestBody }) body: z.infer<typeof DemoRequestBody>) {
    if (body.website && body.website.trim() !== '') {
      throw new BadRequestException({
        code: 'antispam_failed',
        message: 'Verificarea anti-spam nu a reușit. Reîncarcă pagina și încearcă din nou.',
      });
    }
    await this.antispam.requireHuman(body.altcha);
    await this.service.create({
      name: body.name,
      organization: body.organization,
      orgType: body.orgType,
      email: body.email,
      phone: body.phone,
      message: body.message,
    });
    return { ok: true };
  }
}

/** Cererile de demonstrație primite: doar proprietarii platformei. */
@Roles('super_admin')
@Controller('platform/demo-requests')
export class DemoRequestsPlatformController {
  constructor(private readonly service: DemoRequestsService) {}

  @Get()
  list(@CurrentAuth() auth: AuthContext) {
    requirePlatform(auth);
    return this.service.list();
  }

  @Post(':id/handled')
  @HttpCode(204)
  async handled(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: z.uuid() }) id: string,
    @Req() req: AuthedRequest,
  ) {
    requirePlatform(auth);
    await this.service.markHandled(id, auth.userId, req.ip ?? null);
  }
}
