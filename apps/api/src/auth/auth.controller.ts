import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server';
import { SkipThrottle, ThrottlerGuard } from '@nestjs/throttler';
import type { Response } from 'express';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { CONFIG } from '../tokens.js';
import { AuthService, type IssuedSession, type RequestMeta } from './auth.service.js';
import { SESSION_COOKIE, type AuthContext, type AuthedRequest } from './auth.types.js';
import { AllowSessionStates, CurrentAuth, Public } from './decorators.js';
import { PasskeysService } from './passkeys.service.js';
import { RequireRecentAuth } from './recent-auth.guard.js';
import { DEVICE_COOKIE, DEVICE_COOKIE_DAYS, SecurityAlerts } from './security-alerts.service.js';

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

// Codul de recuperare: „7KQ4-M2XP” (cu sau fără cratimă, litere mici sau mari).
const RecoveryBody = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9]{4}[\s-]?[A-Za-z0-9]{4}$/, 'Codul are 8 caractere.'),
});

// Răspunsul browserului la o cheie de securitate (verificat apoi de biblioteca WebAuthn).
const AssertionBody = z.object({ response: z.looseObject({ id: z.string().max(1500) }) });
const RegistrationBody = z.object({
  name: z.string().trim().min(1).max(60),
  response: z.looseObject({ id: z.string().max(1500) }),
});

// Limită de cereri pe adresă IP pentru toate rutele de autentificare (limita „auth” din ThrottlerModule).
@UseGuards(ThrottlerGuard)
@SkipThrottle({ reports: true, verify: true })
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly passkeys: PasskeysService,
    private readonly alerts: SecurityAlerts,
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
    await this.recognizeDevice(auth, req, res);
    // Codurile de recuperare se arată o singură dată, acum.
    return { state: session.state, recoveryCodes: session.recoveryCodes };
  }

  /** Intrarea cu un cod de recuperare (fără telefon). */
  @AllowSessionStates('mfa_required')
  @Post('2fa/recovery')
  @HttpCode(200)
  async recoveryLogin(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: RecoveryBody }) body: z.infer<typeof RecoveryBody>,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const session = await this.auth.verifyRecoveryLogin(auth, body.code, meta(req));
    this.setCookie(res, session);
    await this.recognizeDevice(auth, req, res);
    return { state: session.state, remainingRecoveryCodes: session.remaining };
  }

  /** Câte coduri de recuperare mai are persoana. */
  @Get('recovery-codes')
  recoveryStatus(@CurrentAuth() auth: AuthContext) {
    return this.auth.recoveryStatus(auth);
  }

  /** Coduri de recuperare noi (cele vechi nu mai merg); cere confirmarea recentă a identității. */
  @RequireRecentAuth()
  @Post('recovery-codes')
  @HttpCode(200)
  regenerateRecoveryCodes(@CurrentAuth() auth: AuthContext, @Req() req: AuthedRequest) {
    return this.auth.regenerateRecoveryCodes(auth, meta(req));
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
    await this.recognizeDevice(auth, req, res);
    return { state: session.state };
  }

  /** Intrarea cu o cheie de securitate: opțiunile pentru browser. */
  @AllowSessionStates('mfa_required')
  @Post('2fa/passkey/options')
  @HttpCode(200)
  passkeyLoginOptions(@CurrentAuth() auth: AuthContext) {
    return this.passkeys.authenticationOptions(auth);
  }

  @AllowSessionStates('mfa_required')
  @Post('2fa/passkey')
  @HttpCode(200)
  async passkeyLogin(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: AssertionBody }) body: z.infer<typeof AssertionBody>,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const session = await this.auth.verifyPasskeyLogin(
      auth,
      body.response as unknown as AuthenticationResponseJSON,
      meta(req),
    );
    this.setCookie(res, session);
    await this.recognizeDevice(auth, req, res);
    return { state: session.state };
  }

  /** Confirmarea identității, din nou, cu codul de 6 cifre (acțiuni periculoase, 5 minute). */
  @Post('reauth')
  @HttpCode(204)
  async reauthTotp(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: CodeBody }) body: z.infer<typeof CodeBody>,
    @Req() req: AuthedRequest,
  ) {
    await this.auth.reauthTotp(auth, body.code, meta(req));
  }

  @Post('reauth/passkey/options')
  @HttpCode(200)
  reauthOptions(@CurrentAuth() auth: AuthContext) {
    return this.passkeys.authenticationOptions(auth);
  }

  @Post('reauth/passkey')
  @HttpCode(204)
  async reauthPasskey(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: AssertionBody }) body: z.infer<typeof AssertionBody>,
    @Req() req: AuthedRequest,
  ) {
    await this.auth.reauthPasskey(
      auth,
      body.response as unknown as AuthenticationResponseJSON,
      meta(req),
    );
  }

  // ---------- Cheile de securitate ale contului ----------

  @SkipThrottle({ auth: true })
  @Get('passkeys')
  listPasskeys(@CurrentAuth() auth: AuthContext) {
    return this.passkeys.list(auth);
  }

  /** Adăugarea unei chei: tot o acțiune periculoasă (cine fură o sesiune nu-și poate pune cheia lui). */
  @RequireRecentAuth()
  @Post('passkeys/options')
  @HttpCode(200)
  passkeyRegistrationOptions(@CurrentAuth() auth: AuthContext) {
    return this.passkeys.registrationOptions(auth);
  }

  @RequireRecentAuth()
  @Post('passkeys')
  @HttpCode(201)
  addPasskey(
    @CurrentAuth() auth: AuthContext,
    @Body({ schema: RegistrationBody }) body: z.infer<typeof RegistrationBody>,
    @Req() req: AuthedRequest,
  ) {
    return this.passkeys.register(
      auth,
      body.response as unknown as RegistrationResponseJSON,
      body.name,
      meta(req),
    );
  }

  @RequireRecentAuth()
  @Delete('passkeys/:id')
  @HttpCode(204)
  async removePasskey(
    @CurrentAuth() auth: AuthContext,
    @Param('id', { schema: z.uuid() }) id: string,
    @Req() req: AuthedRequest,
  ) {
    await this.passkeys.remove(auth, id, meta(req));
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

  /** După intrare: recunoaște browserul; de pe unul nou, persoana primește o alertă pe email. */
  private async recognizeDevice(auth: AuthContext, req: AuthedRequest, res: Response) {
    const cookies = req.cookies as Record<string, string> | undefined;
    const token = await this.alerts.afterLogin(auth, cookies?.[DEVICE_COOKIE], meta(req));
    res.cookie(DEVICE_COOKIE, token, {
      ...this.cookieOptions(),
      maxAge: DEVICE_COOKIE_DAYS * 86_400_000,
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
