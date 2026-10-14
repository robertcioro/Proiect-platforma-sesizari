import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { SkipThrottle, ThrottlerGuard } from '@nestjs/throttler';
import { isInRomania, REPORT_LIMITS } from '@sesizo/shared';
import { z } from 'zod';
import { Public } from '../auth/decorators.js';
import { PublicService } from './public.service.js';

const SlugParam = z.string().regex(/^[a-z0-9-]{1,60}$/);

// În formularele cu fișier, toate câmpurile sosesc ca text; câmpurile goale devin „lipsă”.
const emptyToUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);

const NewReportBody = z
  .object({
    categoryId: z.uuid(),
    lat: z.coerce.number().min(-90).max(90),
    lng: z.coerce.number().min(-180).max(180),
    description: z.preprocess(
      emptyToUndefined,
      z.string().trim().max(REPORT_LIMITS.descriptionMaxLength).optional(),
    ),
    address: z.preprocess(emptyToUndefined, z.string().trim().max(200).optional()),
    email: z.preprocess(emptyToUndefined, z.email().max(254).optional()),
  })
  .refine((b) => isInRomania(b.lat, b.lng), {
    message: 'Locația trebuie să fie în România.',
    path: ['lat'],
  });

/** Rute pentru portalul cetățeanului: fără cont, fără cookie. */
@Public()
@Controller('public/institutions')
export class PublicController {
  constructor(private readonly service: PublicService) {}

  @Get()
  list() {
    return this.service.listInstitutions();
  }

  @Get(':slug')
  institution(@Param('slug', { schema: SlugParam }) slug: string) {
    return this.service.institutionPage(slug);
  }

  // Limită de sesizări pe adresă IP (anti-abuz de bază; verificarea contactului vine la Pasul 2).
  @UseGuards(ThrottlerGuard)
  @SkipThrottle({ auth: true })
  @Post(':slug/reports')
  @UseInterceptors(
    FileInterceptor('photo', {
      // Fără „dest”: fișierul rămâne în memorie (nu ajunge pe disc înainte de verificare).
      limits: { fileSize: REPORT_LIMITS.photoMaxBytes, files: 1, fields: 10, fieldSize: 10_000 },
    }),
  )
  create(
    @Param('slug', { schema: SlugParam }) slug: string,
    @Body({ schema: NewReportBody }) body: z.infer<typeof NewReportBody>,
    @UploadedFile() photo: { buffer: Buffer } | undefined,
  ) {
    return this.service.createReport(slug, body, photo?.buffer);
  }
}
