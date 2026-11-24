import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { SkipThrottle, ThrottlerGuard } from '@nestjs/throttler';
import { isInRomania, REPORT_LIMITS } from '@sesizo/shared';
import type { Response } from 'express';
import { z } from 'zod';
import { Public } from '../auth/decorators.js';
import { CitizenAuthService } from '../citizen/citizen-auth.service.js';
import { CITIZEN_COOKIE, type CitizenRequest } from '../citizen/citizen.guard.js';
import { RequiresFeature } from '../features/feature.guard.js';
import type { FileStorage } from '../storage/storage.js';
import { ALTCHA, STORAGE } from '../tokens.js';
import type { AltchaGuard } from './altcha.js';
import { ConfirmationService } from './confirmation.service.js';
import { AntiSpamService } from './antispam.service.js';
import { MyReportsService } from './my-reports.service.js';
import { PublicService } from './public.service.js';
import { SEALED_TOKEN } from './sealed-token.js';
import { PublicMapService } from './public-map.service.js';
import { SupportService } from './support.service.js';
import { TrackingService } from './tracking.service.js';

const SlugParam = z.string().regex(/^[a-z0-9-]{1,60}$/);
const TokenParam = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const SealedTokenParam = z.string().regex(SEALED_TOKEN);
const MyReportsLinkBody = z.object({
  email: z.email().max(254),
  altcha: z.string().max(10_000),
});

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
    // Numele, opțional: îl vede doar personalul primăriei.
    name: z.preprocess(emptyToUndefined, z.string().trim().max(100).optional()),
    // Emailul (cu anti-spam): sesizarea se confirmă apoi din emailul primit.
    email: z.preprocess(emptyToUndefined, z.email().max(254).optional()),
    altcha: z.preprocess(emptyToUndefined, z.string().max(10_000).optional()),
    // Câmp ascuns în formular: oamenii nu-l văd, roboții îl completează.
    website: z.string().max(200).optional(),
  })
  .refine((b) => isInRomania(b.lat, b.lng), {
    message: 'Locația trebuie să fie în România.',
    path: ['lat'],
  });
// Emailul e obligatoriu, în afară de cetățeanul aflat în cont (se folosește emailul contului).

const NearbyQuery = z
  .object({
    categoryId: z.uuid(),
    lat: z.coerce.number().min(-90).max(90),
    lng: z.coerce.number().min(-180).max(180),
  })
  .refine((q) => isInRomania(q.lat, q.lng), { message: 'Locația trebuie să fie în România.' });

const MapQuery = z.object({
  categorie: z.preprocess((v) => (v === '' ? undefined : v), z.uuid().optional()),
  stare: z.enum(['open', 'resolved', 'all']).default('all'),
  zile: z.coerce
    .number()
    .refine((n) => [30, 90, 365].includes(n))
    .default(90),
});

const ReportCodeParam = z.string().regex(/^SZ-\d{4}-\d{6}$/i);
// Fie emailul confirmat dinainte cu cod (token), fie emailul + anti-spam (confirmare din email).
const SupportBody = z
  .object({
    email: z.email().max(254).optional(),
    altcha: z.string().max(10_000).optional(),
    website: z.string().max(200).optional(),
  })
  .refine((b) => Boolean(b.email), {
    message: 'Adresa de email este obligatorie.',
    path: ['email'],
  });

const TrackingLinkBody = z.object({
  code: z
    .string()
    .trim()
    .regex(/^SZ-\d{4}-\d{6}$/i),
  email: z.email().max(254),
  altcha: z.string().max(10_000),
});

/** Câmpul ascuns („website”) completat: aproape sigur un robot. */
function rejectBots(honeypot: string | undefined): void {
  if (honeypot && honeypot.trim() !== '') {
    throw new BadRequestException({
      code: 'antispam_failed',
      message: 'Verificarea anti-spam nu a reușit. Reîncarcă pagina și încearcă din nou.',
    });
  }
}

/** Rute pentru portalul cetățeanului: fără cont, fără cookie. */
@Public()
@Controller('public/institutions')
export class PublicController {
  constructor(
    private readonly service: PublicService,
    private readonly antispam: AntiSpamService,
    private readonly tracking: TrackingService,
    private readonly support: SupportService,
    private readonly publicMap: PublicMapService,
    private readonly myReports: MyReportsService,
    private readonly confirmation: ConfirmationService,
    private readonly citizens: CitizenAuthService,
    @Inject(STORAGE) private readonly storage: FileStorage,
  ) {}

  @Get()
  list() {
    return this.service.listInstitutions();
  }

  @Get(':slug')
  institution(@Param('slug', { schema: SlugParam }) slug: string) {
    return this.service.institutionPage(slug);
  }

  // Limită de sesizări pe adresă IP; în plus, limită pe email (în serviciu).
  @UseGuards(ThrottlerGuard)
  @SkipThrottle({ auth: true, verify: true })
  @Post(':slug/reports')
  @UseInterceptors(
    FileInterceptor('photo', {
      // Fără „dest”: fișierul rămâne în memorie (nu ajunge pe disc înainte de verificare).
      limits: { fileSize: REPORT_LIMITS.photoMaxBytes, files: 1, fields: 12, fieldSize: 10_000 },
    }),
  )
  async create(
    @Param('slug', { schema: SlugParam }) slug: string,
    @Body({ schema: NewReportBody }) body: z.infer<typeof NewReportBody>,
    @UploadedFile() photo: { buffer: Buffer } | undefined,
    @Req() req: CitizenRequest,
  ) {
    rejectBots(body.website);
    // Din contul de cetățean: sesizarea pleacă cu emailul contului (deja confirmat).
    const account = await this.citizens.optionalAccount(req.cookies?.[CITIZEN_COOKIE]);
    if (!account && !body.email) {
      throw new BadRequestException({
        code: 'email_required',
        message: 'Adresa de email este obligatorie.',
      });
    }
    return this.service.createReport(
      slug,
      { ...body, email: account?.email ?? body.email! },
      photo?.buffer,
      account?.id ?? null,
    );
  }

  /** Harta publică: sesizările validate de operator, doar cu informațiile publice. */
  @RequiresFeature('publicMap')
  @Get(':slug/map')
  async map(
    @Param('slug', { schema: SlugParam }) slug: string,
    @Query({ schema: MapQuery }) q: z.infer<typeof MapQuery>,
    @Res({ passthrough: true }) res: Response,
  ) {
    // Date publice: pot sta puțin în cache (un minut).
    res.setHeader('Cache-Control', 'public, max-age=60');
    const inst = await this.service.findInstitution(slug);
    return this.publicMap.list(inst, { categoryId: q.categorie, state: q.stare, days: q.zile });
  }

  /**
   * Stema primăriei (PNG). Adresa conține versiunea (?v=), deci poate sta mult în cache:
   * o stemă nouă are altă adresă.
   */
  @Get(':slug/logo')
  async logo(
    @Param('slug', { schema: SlugParam }) slug: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const inst = await this.service.findInstitution(slug);
    const logo = (inst.branding as { logo?: { key: string } }).logo;
    if (!logo?.key) {
      throw new NotFoundException({ code: 'not_found', message: 'Primăria nu are stemă.' });
    }
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(await this.storage.get(logo.key), {
      type: 'image/png',
      disposition: 'inline',
    });
  }

  /** Cifrele și „Rezolvate recent” de pe pagina primăriei. */
  @Get(':slug/stats')
  async stats(
    @Param('slug', { schema: SlugParam }) slug: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Cache-Control', 'public, max-age=60');
    const inst = await this.service.findInstitution(slug);
    return this.publicMap.stats(inst);
  }

  /** O sesizare de pe harta publică (pagina „Mă afectează și pe mine”). */
  @RequiresFeature('publicMap')
  @Get(':slug/public-reports/:code')
  async publicReport(
    @Param('slug', { schema: SlugParam }) slug: string,
    @Param('code', { schema: ReportCodeParam }) code: string,
  ) {
    const inst = await this.service.findInstitution(slug);
    return this.publicMap.one(inst, code);
  }

  /** Sesizări deschise, din aceeași categorie, foarte aproape de locul ales (posibil aceeași problemă). */
  @RequiresFeature('supporters')
  @Get(':slug/nearby')
  async nearby(
    @Param('slug', { schema: SlugParam }) slug: string,
    @Query({ schema: NearbyQuery }) q: z.infer<typeof NearbyQuery>,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Cache-Control', 'no-store');
    const inst = await this.service.findInstitution(slug);
    return this.support.nearby(inst, q.lat, q.lng, q.categoryId);
  }

  /** „E aceeași problemă”: susținerea unei sesizări existente, cu emailul confirmat. */
  @UseGuards(ThrottlerGuard)
  @SkipThrottle({ auth: true, verify: true })
  @RequiresFeature('supporters')
  @Post(':slug/reports/:code/support')
  @HttpCode(200)
  async supportReport(
    @Param('slug', { schema: SlugParam }) slug: string,
    @Param('code', { schema: ReportCodeParam }) code: string,
    @Body({ schema: SupportBody }) body: z.infer<typeof SupportBody>,
  ) {
    rejectBots(body.website);
    const inst = await this.service.findInstitution(slug);
    await this.antispam.requireHuman(body.altcha);
    await this.support.requestSupport(inst, code, body.email!);
    return { code: code.toUpperCase(), pending: true };
  }

  /** „Am deja un cod”: retrimite linkul de urmărire pe email (răspuns identic oricum). */
  @UseGuards(ThrottlerGuard)
  @SkipThrottle({ auth: true, reports: true })
  @Post(':slug/tracking-link')
  @HttpCode(202)
  async trackingLink(
    @Param('slug', { schema: SlugParam }) slug: string,
    @Body({ schema: TrackingLinkBody }) body: z.infer<typeof TrackingLinkBody>,
  ) {
    const inst = await this.service.findInstitution(slug);
    await this.antispam.requireHuman(body.altcha);
    await this.tracking.sendLink(inst, body.code, body.email);
    return { status: 'accepted' };
  }

  /** „Sesizările mele”: link pe email cu toate sesizările adresei (răspuns identic oricum). */
  @UseGuards(ThrottlerGuard)
  @SkipThrottle({ auth: true, reports: true })
  @RequiresFeature('myReports')
  @Post(':slug/my-reports-link')
  @HttpCode(202)
  async myReportsLink(
    @Param('slug', { schema: SlugParam }) slug: string,
    @Body({ schema: MyReportsLinkBody }) body: z.infer<typeof MyReportsLinkBody>,
  ) {
    const inst = await this.service.findInstitution(slug);
    await this.antispam.requireHuman(body.altcha);
    this.myReports.requestLink(inst, body.email);
    return { status: 'accepted' };
  }

  /** Clicul pe „Confirmă” din email (sesizare nouă sau susținere). */
  @UseGuards(ThrottlerGuard)
  @SkipThrottle({ auth: true, reports: true })
  @Post(':slug/confirmations/:token')
  @HttpCode(200)
  async confirm(
    @Param('slug', { schema: SlugParam }) slug: string,
    @Param('token', { schema: SealedTokenParam }) token: string,
  ) {
    const inst = await this.service.findInstitution(slug);
    return this.confirmation.confirm(inst, token);
  }

  @RequiresFeature('myReports')
  @Get(':slug/my-reports/:token')
  async myReportsList(
    @Param('slug', { schema: SlugParam }) slug: string,
    @Param('token', { schema: SealedTokenParam }) token: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    // Date personale: nu se păstrează în cache-uri intermediare.
    res.setHeader('Cache-Control', 'private, no-store');
    const inst = await this.service.findInstitution(slug);
    return this.myReports.list(inst, token);
  }
}

const PhotoKindQuery = z.object({
  kind: z.enum(['citizen', 'after']).default('citizen'),
  // Pozele cetățeanului, în ordinea trimiterii (0 = poza de la sesizare).
  n: z.coerce.number().int().min(0).max(10).default(0),
});
const DetailBody = z.object({
  text: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.string().trim().max(1000).optional(),
  ),
});
const FeedbackBody = z.object({
  satisfied: z.boolean(),
  comment: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.string().trim().max(1000).optional(),
  ),
});

/** Anti-spam și pagina de urmărire. */
@Public()
@Controller('public')
export class PublicMiscController {
  constructor(
    @Inject(ALTCHA) private readonly altcha: AltchaGuard,
    private readonly tracking: TrackingService,
  ) {}

  /** Provocarea anti-spam (ALTCHA), rezolvată de browser în fundal. */
  @Get('challenge')
  challenge(@Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    return this.altcha.challenge();
  }

  @Get('track/:token')
  track(
    @Param('token', { schema: TokenParam }) token: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    // Pagina conține date despre sesizare: nu se păstrează în cache-uri intermediare.
    res.setHeader('Cache-Control', 'private, no-store');
    return this.tracking.view(token);
  }

  /** Părerea cetățeanului după rezolvare (o singură dată). */
  @UseGuards(ThrottlerGuard)
  @SkipThrottle({ auth: true, reports: true })
  @Post('track/:token/feedback')
  @HttpCode(204)
  async feedback(
    @Param('token', { schema: TokenParam }) token: string,
    @Body({ schema: FeedbackBody }) body: z.infer<typeof FeedbackBody>,
  ) {
    await this.tracking.feedback(token, body.satisfied, body.comment);
  }

  /** „Adaugă un detaliu”: text și/sau poză de la autor, cât sesizarea e deschisă. */
  @UseGuards(ThrottlerGuard)
  @SkipThrottle({ auth: true, verify: true })
  @Post('track/:token/details')
  @HttpCode(204)
  @UseInterceptors(
    FileInterceptor('photo', {
      // În memorie: fișierul nu ajunge pe disc înainte de verificare.
      limits: { fileSize: REPORT_LIMITS.photoMaxBytes, files: 1, fields: 2, fieldSize: 5_000 },
    }),
  )
  async addDetail(
    @Param('token', { schema: TokenParam }) token: string,
    @Body({ schema: DetailBody }) body: z.infer<typeof DetailBody>,
    @UploadedFile() photo: { buffer: Buffer } | undefined,
  ) {
    await this.tracking.addDetail(token, body.text, photo?.buffer);
  }

  @Get('track/:token/photo')
  async photo(
    @Param('token', { schema: TokenParam }) token: string,
    @Query({ schema: PhotoKindQuery }) q: z.infer<typeof PhotoKindQuery>,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(await this.tracking.photo(token, q.kind, q.n), {
      type: 'image/jpeg',
      disposition: 'inline',
    });
  }
}
