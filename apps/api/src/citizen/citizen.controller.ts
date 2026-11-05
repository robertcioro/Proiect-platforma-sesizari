import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { SkipThrottle, ThrottlerGuard } from '@nestjs/throttler';
import type { Response } from 'express';
import { z } from 'zod';
import { Public } from '../auth/decorators.js';
import type { RequestMeta } from '../auth/auth.service.js';
import type { AppConfig } from '../config.js';
import { AntiSpamService } from '../public/antispam.service.js';
import { CONFIG } from '../tokens.js';
import {
  CitizenAuthService,
  type CitizenContext,
  type IssuedCitizenSession,
} from './citizen-auth.service.js';
import { CitizenHistoryService } from './citizen-history.service.js';
import {
  CITIZEN_COOKIE,
  CitizenGuard,
  CurrentCitizen,
  type CitizenRequest,
} from './citizen.guard.js';

const TokenParam = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const Name = z.string().trim().min(2).max(60);
const Password = z.string().min(1).max(200);

const RegisterBody = z.object({
  name: Name,
  email: z.email().max(254),
  password: Password,
  altcha: z.string().max(10_000),
  // Câmp ascuns în formular: oamenii nu-l văd, roboții îl completează.
  website: z.string().max(200).optional(),
});
const LoginBody = z.object({ email: z.email().max(254), password: Password });
const EmailBody = z.object({ email: z.email().max(254), altcha: z.string().max(10_000) });
const NewPasswordBody = z.object({ password: Password });
const ChangePasswordBody = z.object({ currentPassword: Password, newPassword: Password });
const ProfileBody = z.object({ name: Name });
const DeleteBody = z.object({ password: Password });

/**
 * Contul de cetățean (portalul public). Rutele sunt @Public() pentru garda personalului;
 * cele din cont cer sesiunea de cetățean (CitizenGuard). Limită pe IP la toate.
 */
@Public()
@UseGuards(ThrottlerGuard)
@SkipThrottle({ reports: true, verify: true })
@Controller('citizen')
export class CitizenController {
  constructor(
    private readonly auth: CitizenAuthService,
    private readonly antispam: AntiSpamService,
    private readonly historyService: CitizenHistoryService,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  /** Cont nou: răspuns identic oricum (nu dezvăluim dacă adresa are deja cont). */
  // Trimite emailuri: limita orară pe IP („verify”), nu cea pe minut.
  @SkipThrottle({ auth: true, reports: true, verify: false })
  @Post('register')
  @HttpCode(202)
  async register(@Body({ schema: RegisterBody }) body: z.infer<typeof RegisterBody>) {
    if (body.website && body.website.trim() !== '') {
      throw new BadRequestException({
        code: 'antispam_failed',
        message: 'Verificarea anti-spam nu a reușit. Reîncarcă pagina și încearcă din nou.',
      });
    }
    await this.antispam.requireHuman(body.altcha);
    await this.auth.register(body.name, body.email, body.password);
    return { status: 'accepted' };
  }

  @Post('verify/:token')
  @HttpCode(200)
  async verify(
    @Param('token', { schema: TokenParam }) token: string,
    @Req() req: CitizenRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.setCookie(res, await this.auth.verify(token, meta(req)));
    return { status: 'ok' };
  }

  @Post('login')
  @HttpCode(200)
  async login(
    @Body({ schema: LoginBody }) body: z.infer<typeof LoginBody>,
    @Req() req: CitizenRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.setCookie(res, await this.auth.login(body.email, body.password, meta(req)));
    return { status: 'ok' };
  }

  /** „Trimite-mi un link de intrare”: răspuns identic oricum. */
  // Trimite emailuri: limita orară pe IP („verify”), nu cea pe minut.
  @SkipThrottle({ auth: true, reports: true, verify: false })
  @Post('login-link')
  @HttpCode(202)
  async loginLink(@Body({ schema: EmailBody }) body: z.infer<typeof EmailBody>) {
    await this.antispam.requireHuman(body.altcha);
    this.auth.requestLoginLink(body.email);
    return { status: 'accepted' };
  }

  @Post('login-link/:token')
  @HttpCode(200)
  async loginWithLink(
    @Param('token', { schema: TokenParam }) token: string,
    @Req() req: CitizenRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.setCookie(res, await this.auth.loginWithLink(token, meta(req)));
    return { status: 'ok' };
  }

  /** „Am uitat parola”: răspuns identic oricum. */
  // Trimite emailuri: limita orară pe IP („verify”), nu cea pe minut.
  @SkipThrottle({ auth: true, reports: true, verify: false })
  @Post('password-reset')
  @HttpCode(202)
  async passwordReset(@Body({ schema: EmailBody }) body: z.infer<typeof EmailBody>) {
    await this.antispam.requireHuman(body.altcha);
    this.auth.requestReset(body.email);
    return { status: 'accepted' };
  }

  @Post('password-reset/:token')
  @HttpCode(200)
  async passwordResetConfirm(
    @Param('token', { schema: TokenParam }) token: string,
    @Body({ schema: NewPasswordBody }) body: z.infer<typeof NewPasswordBody>,
    @Req() req: CitizenRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.setCookie(res, await this.auth.resetPassword(token, body.password, meta(req)));
    return { status: 'ok' };
  }

  // ---------- În cont ----------

  @UseGuards(CitizenGuard)
  @SkipThrottle({ auth: true })
  @Get('me')
  me(@CurrentCitizen() citizen: CitizenContext, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'private, no-store');
    return this.auth.me(citizen);
  }

  /** Sesizările trimise și susținute, la toate primăriile. */
  @UseGuards(CitizenGuard)
  @SkipThrottle({ auth: true })
  @Get('history')
  history(@CurrentCitizen() citizen: CitizenContext, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'private, no-store');
    return this.historyService.history(citizen);
  }

  /** Puncte, nivel, insigne și cifrele „Impactul tău”. */
  @UseGuards(CitizenGuard)
  @SkipThrottle({ auth: true })
  @Get('progress')
  progress(@CurrentCitizen() citizen: CitizenContext, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'private, no-store');
    return this.historyService.progress(citizen);
  }

  @UseGuards(CitizenGuard)
  @Patch('me')
  @HttpCode(204)
  async updateProfile(
    @CurrentCitizen() citizen: CitizenContext,
    @Body({ schema: ProfileBody }) body: z.infer<typeof ProfileBody>,
  ) {
    await this.auth.updateName(citizen, body.name);
  }

  @UseGuards(CitizenGuard)
  @Post('password')
  @HttpCode(204)
  async changePassword(
    @CurrentCitizen() citizen: CitizenContext,
    @Body({ schema: ChangePasswordBody }) body: z.infer<typeof ChangePasswordBody>,
    @Req() req: CitizenRequest,
  ) {
    await this.auth.changePassword(citizen, body.currentPassword, body.newPassword, meta(req));
  }

  /** „Descarcă datele mele”: contul, istoricul și punctele, ca fișier JSON. */
  @UseGuards(CitizenGuard)
  @SkipThrottle({ auth: true })
  @Get('export')
  async export(
    @CurrentCitizen() citizen: CitizenContext,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Disposition', 'attachment; filename="datele-mele.json"');
    return {
      exportedAt: new Date().toISOString(),
      account: await this.auth.exportAccount(citizen),
      reports: await this.historyService.history(citizen),
      progress: await this.historyService.progress(citizen),
    };
  }

  /** „Șterge contul”: cu parola; sesizările rămân la primării. */
  @UseGuards(CitizenGuard)
  @Post('delete')
  @HttpCode(204)
  async deleteAccount(
    @CurrentCitizen() citizen: CitizenContext,
    @Body({ schema: DeleteBody }) body: z.infer<typeof DeleteBody>,
    @Req() req: CitizenRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.auth.deleteAccount(citizen, body.password, meta(req));
    res.clearCookie(CITIZEN_COOKIE, this.cookieOptions());
  }

  @UseGuards(CitizenGuard)
  @Post('logout')
  @HttpCode(204)
  async logout(
    @CurrentCitizen() citizen: CitizenContext,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.auth.logout(citizen);
    res.clearCookie(CITIZEN_COOKIE, this.cookieOptions());
  }

  private setCookie(res: Response, session: IssuedCitizenSession) {
    res.cookie(CITIZEN_COOKIE, session.token, {
      ...this.cookieOptions(),
      expires: session.expiresAt,
    });
  }

  private cookieOptions() {
    return {
      httpOnly: true,
      secure: this.config.cookieSecure,
      // „Lax”: cetățeanul care vine dintr-un link din email își vede contul direct. Modificările
      // sunt apărate în plus de verificarea originii (CitizenGuard).
      sameSite: 'lax' as const,
      path: '/',
    };
  }
}

function meta(req: CitizenRequest): RequestMeta {
  return { ip: req.ip, userAgent: req.get('user-agent') };
}
