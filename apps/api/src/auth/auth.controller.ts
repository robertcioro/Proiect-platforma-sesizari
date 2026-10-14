import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res, UseGuards } from '@nestjs/common';
import { SkipThrottle, ThrottlerGuard } from '@nestjs/throttler';
import type { Response } from 'express';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { CONFIG } from '../tokens.js';
import { AuthService, type IssuedSession, type RequestMeta } from './auth.service.js';
import { SESSION_COOKIE, type AuthContext, type AuthedRequest } from './auth.types.js';
import { AllowSessionStates, CurrentAuth, Public } from './decorators.js';

const LoginBody = z.object({
  email: z.email().max(254),
  password: z.string().min(1).max(200),
});

const CodeBody = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Codul are 6 cifre.'),
});

// Limită de cereri pe adresă IP pentru toate rutele de autentificare (limita „auth” din ThrottlerModule).
@UseGuards(ThrottlerGuard)
@SkipThrottle({ reports: true, verify: true })
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(
    @Body({ schema: LoginBody }) body: z.infer<typeof LoginBody>,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const session = await this.auth.login(body.email, body.password, meta(req));
    this.setCookie(res, session);
    return { state: session.state };
  }

  @AllowSessionStates('mfa_setup_required')
  @Post('2fa/setup')
  @HttpCode(200)
  startTotpSetup(@CurrentAuth() auth: AuthContext) {
    return this.auth.startTotpSetup(auth);
  }

  @AllowSessionStates('mfa_setup_required')
  @Post('2fa/enable')
  @HttpCode(200)
  async confirmTotpSetup(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: CodeBody }) body: z.infer<typeof CodeBody>,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const session = await this.auth.confirmTotpSetup(auth, body.code, meta(req));
    this.setCookie(res, session);
    return { state: session.state };
  }

  @AllowSessionStates('mfa_required')
  @Post('2fa/verify')
  @HttpCode(200)
  async verifyTotp(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: CodeBody }) body: z.infer<typeof CodeBody>,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const session = await this.auth.verifyTotpLogin(auth, body.code, meta(req));
    this.setCookie(res, session);
    return { state: session.state };
  }

  @AllowSessionStates('mfa_required', 'mfa_setup_required', 'active')
  @Post('logout')
  @HttpCode(204)
  async logout(
    @CurrentAuth() auth: AuthContext,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.auth.logout(auth, meta(req));
    res.clearCookie(SESSION_COOKIE, this.cookieOptions());
  }

  @SkipThrottle({ auth: true })
  @Get('me')
  me(@CurrentAuth() auth: AuthContext) {
    return this.auth.me(auth);
  }

  private setCookie(res: Response, session: IssuedSession) {
    res.cookie(SESSION_COOKIE, session.token, {
      ...this.cookieOptions(),
      expires: session.expiresAt,
    });
  }

  private cookieOptions() {
    return {
      httpOnly: true, // inaccesibil din JavaScript (protecție XSS)
      secure: this.config.cookieSecure, // doar HTTPS în producție
      sameSite: 'strict' as const, // nu se trimite din alte site-uri (protecție CSRF)
      path: '/',
    };
  }
}

function meta(req: AuthedRequest): RequestMeta {
  return { ip: req.ip, userAgent: req.get('user-agent') };
}
