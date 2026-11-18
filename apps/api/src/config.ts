import { hkdfSync } from 'node:crypto';
import { z } from 'zod';

const bool = z
  .enum(['true', 'false'])
  .transform((v) => v === 'true')
  .optional();

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PRODUCT_NAME: z.string().min(1),
  API_PORT: z.coerce.number().int().positive().default(3001),
  // Implicit doar pe calculatorul local; într-un container se setează 0.0.0.0.
  API_HOST: z.string().min(1).default('127.0.0.1'),
  DATABASE_URL_APP: z.url(),
  // 32 de octeți, codați base64. Cripteaza secretele 2FA din baza de date.
  TOTP_ENCRYPTION_KEY: z
    .string()
    .refine((v) => Buffer.from(v, 'base64').length === 32, 'trebuie să fie 32 de octeți în base64'),
  COOKIE_SECURE: bool,
  // Cui îi credem adresa IP din antetul X-Forwarded-For (pentru limitele de încercări):
  // „false” (implicit): nimănui; „private”: doar rețelei interne (serverul din față și aplicațiile
  // web, în containere). „true” nu e permis: oricine și-ar putea „inventa” adresa IP.
  TRUST_PROXY: z.enum(['false', 'private']).optional(),
  LOGIN_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(10),
  REPORT_RATE_LIMIT_PER_HOUR: z.coerce.number().int().positive().default(10),
  VERIFY_RATE_LIMIT_PER_HOUR: z.coerce.number().int().positive().default(20),
  // Folderul pentru pozele sesizărilor (stocare locală, doar până la alegerea stocării S3 din UE).
  STORAGE_DIR: z.string().min(1).default('../../.data/uploads'),
  // Adresa portalului public, pentru linkurile din emailuri (ex. https://sesizo.ro).
  PUBLIC_BASE_URL: z.url().default('http://127.0.0.1:3000'),
  // Adresa aplicației de personal, pentru linkurile din emailurile către funcționari.
  STAFF_BASE_URL: z.url().default('http://127.0.0.1:3002'),
  // Alte adrese de la care pot veni modificări cu sesiune (ex. un al doilea domeniu), separate prin virgulă.
  TRUSTED_ORIGINS: z.string().default(''),
  // Cheile de securitate (WebAuthn): numele site-ului (ex. sesizo.ro). Implicit, din STAFF_BASE_URL
  // (pentru o adresă IP, „localhost”: browserele nu acceptă chei pe adrese IP).
  WEBAUTHN_RP_ID: z.string().optional(),
  // Doar în dezvoltare: adrese din rețeaua locală (ex. telefonul), aceleași ca pentru Next.js.
  DEV_ALLOWED_ORIGINS: z.string().default(''),
  // Sarcini automate (alerte de termen, rezumat zilnic, retrimiterea emailurilor).
  JOBS_ENABLED: bool,
  JOBS_INTERVAL_SECONDS: z.coerce.number().int().min(10).default(300),
  // Ora (în România) de la care se trimite rezumatul zilnic.
  DIGEST_HOUR: z.coerce.number().int().min(0).max(23).default(8),
  // Email: „smtp” (Mailpit local / furnizorul real) sau „memory” (teste automate).
  MAIL_MODE: z.enum(['smtp', 'memory']).default('smtp'),
  SMTP_HOST: z.string().min(1).default('127.0.0.1'),
  SMTP_PORT: z.coerce.number().int().positive().default(1025),
  SMTP_SECURE: bool,
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  MAIL_FROM_ADDRESS: z.email().default('no-reply@example.test'),
  // Anti-spam: câte verificări de email / sesizări pe zi, pentru aceeași adresă de email.
  EMAIL_VERIFICATIONS_PER_DAY: z.coerce.number().int().positive().default(10),
  REPORTS_PER_EMAIL_PER_DAY: z.coerce.number().int().positive().default(5),
  // Limita de emailuri către cetățeni pe instituție, pe oră (protecție la abuz sau erori).
  MESSAGES_PER_INSTITUTION_PER_HOUR: z.coerce.number().int().positive().default(500),
  // Dificultatea verificării anti-spam (ALTCHA). Reglată pentru ~1 s pe un telefon obișnuit
  // (măsurat în browser); mai mică doar în testele automate.
  ALTCHA_COST: z.coerce.number().int().positive().default(100),
  ALTCHA_MAX_COUNTER: z.coerce.number().int().positive().default(3000),
});

export type AppConfig = {
  env: 'development' | 'test' | 'production';
  productName: string;
  port: number;
  host: string;
  databaseUrl: string;
  totpEncryptionKey: Buffer;
  cookieSecure: boolean;
  trustProxy: false | string;
  loginRateLimitPerMinute: number;
  /** Câte sesizări pe oră se acceptă de la aceeași adresă IP. */
  reportRateLimitPerHour: number;
  /** Câte coduri de email / linkuri de urmărire pe oră de la aceeași adresă IP. */
  verifyRateLimitPerHour: number;
  storageDir: string;
  publicBaseUrl: string;
  staffBaseUrl: string;
  /** Originile de la care acceptăm modificări făcute cu sesiune (apărare CSRF, pe lângă SameSite). */
  trustedOrigins: string[];
  /** Cheile de securitate: numele site-ului și adresele de pe care se pot folosi. */
  webauthn: { rpId: string; origins: string[] };
  /** Doar în dezvoltare: numele de gazdă permise în plus (ex. IP-ul laptopului în rețea). */
  devAllowedHosts: string[];
  jobs: { enabled: boolean; intervalMs: number; digestHour: number };
  mail: {
    mode: 'smtp' | 'memory';
    host: string;
    port: number;
    secure: boolean;
    user: string | undefined;
    password: string | undefined;
    fromAddress: string;
  };
  emailVerificationsPerDay: number;
  reportsPerEmailPerDay: number;
  messagesPerInstitutionPerHour: number;
  altcha: { cost: number; maxCounter: number; signatureSecret: string; keySecret: string };
  /** Cheie pentru semnarea linkurilor de urmărire. */
  trackingKey: Buffer;
  /** Cheia linkului „Sesizările mele” (criptat: emailul nu apare în adresă). */
  myReportsKey: Buffer;
  /** Cheia linkului „Confirmă” (sesizare nouă sau susținere). */
  confirmKey: Buffer;
  /** Cheia linkurilor programărilor („Confirmă”, „Mută sau anulează”). */
  appointmentKey: Buffer;
  /** Cheia linkurilor „Anunță-mă” de pe harta orașului (confirmare, renunțare). */
  cityKey: Buffer;
  /** Cheia amprentei codurilor de recuperare 2FA (o bază copiată nu ajunge pentru ghicirea lor). */
  recoveryCodeKey: Buffer;
  /** Cheie pentru hash-ul codurilor de verificare trimise pe email. */
  /** Încercări greșite (parolă sau cod 2FA) înainte de blocarea temporară a contului. */
  maxFailedLogins: number;
  lockoutMinutes: number;
  /** Cât timp are utilizatorul să introducă codul 2FA după parolă. */
  pendingSessionMinutes: number;
  /** Durata maximă a unei sesiuni active și deconectarea după inactivitate. */
  sessionHours: number;
  /** Proprietarul platformei (acces la toate instituțiile): sesiune mai scurtă. */
  platformSessionHours: number;
  platformIdleMinutes: number;
  idleMinutes: number;
};

export function loadConfig(env: NodeJS.ProcessEnv): AppConfig {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Configurare invalidă (verifică .env):\n${issues.join('\n')}`);
  }
  const e = parsed.data;
  // Cheia principală (TOTP_ENCRYPTION_KEY) e folosită direct doar pentru secretele 2FA;
  // pentru celelalte scopuri derivăm chei separate (HKDF), ca o cheie să nu servească la două lucruri.
  const master = Buffer.from(e.TOTP_ENCRYPTION_KEY, 'base64');
  return {
    env: e.NODE_ENV,
    productName: e.PRODUCT_NAME,
    port: e.API_PORT,
    host: e.API_HOST,
    databaseUrl: e.DATABASE_URL_APP,
    totpEncryptionKey: Buffer.from(e.TOTP_ENCRYPTION_KEY, 'base64'),
    // Implicit: cookie-uri doar prin HTTPS, cu excepția dezvoltării locale și a testelor.
    cookieSecure: e.COOKIE_SECURE ?? e.NODE_ENV === 'production',
    trustProxy: e.TRUST_PROXY === 'private' ? 'loopback, linklocal, uniquelocal' : false,
    loginRateLimitPerMinute: e.LOGIN_RATE_LIMIT_PER_MINUTE,
    reportRateLimitPerHour: e.REPORT_RATE_LIMIT_PER_HOUR,
    verifyRateLimitPerHour: e.VERIFY_RATE_LIMIT_PER_HOUR,
    storageDir: e.STORAGE_DIR,
    publicBaseUrl: e.PUBLIC_BASE_URL.replace(/\/$/, ''),
    staffBaseUrl: e.STAFF_BASE_URL.replace(/\/$/, ''),
    devAllowedHosts: e.DEV_ALLOWED_ORIGINS.split(',')
      .map((h) => h.trim())
      .filter(Boolean),
    trustedOrigins: [
      new URL(e.PUBLIC_BASE_URL).origin,
      new URL(e.STAFF_BASE_URL).origin,
      ...e.TRUSTED_ORIGINS.split(',')
        .map((o) => o.trim())
        .filter(Boolean)
        .map((o) => new URL(o).origin),
    ],
    webauthn: webauthnConfig(e.STAFF_BASE_URL, e.WEBAUTHN_RP_ID, e.NODE_ENV),
    jobs: {
      // Implicit pornite, dar nu în testele automate (acolo le apelăm direct).
      enabled: e.JOBS_ENABLED ?? e.NODE_ENV !== 'test',
      intervalMs: e.JOBS_INTERVAL_SECONDS * 1000,
      digestHour: e.DIGEST_HOUR,
    },
    mail: {
      mode: e.MAIL_MODE,
      host: e.SMTP_HOST,
      port: e.SMTP_PORT,
      secure: e.SMTP_SECURE ?? false,
      user: e.SMTP_USER,
      password: e.SMTP_PASSWORD,
      fromAddress: e.MAIL_FROM_ADDRESS,
    },
    emailVerificationsPerDay: e.EMAIL_VERIFICATIONS_PER_DAY,
    reportsPerEmailPerDay: e.REPORTS_PER_EMAIL_PER_DAY,
    messagesPerInstitutionPerHour: e.MESSAGES_PER_INSTITUTION_PER_HOUR,
    altcha: {
      cost: e.ALTCHA_COST,
      maxCounter: e.ALTCHA_MAX_COUNTER,
      signatureSecret: derive(master, 'altcha-signature').toString('base64url'),
      keySecret: derive(master, 'altcha-key').toString('base64url'),
    },
    trackingKey: derive(master, 'tracking-link'),
    myReportsKey: derive(master, 'my-reports-link'),
    confirmKey: derive(master, 'confirm-link'),
    appointmentKey: derive(master, 'appointment-link'),
    recoveryCodeKey: derive(master, 'recovery-codes'),
    cityKey: derive(master, 'city-link'),
    maxFailedLogins: 5,
    lockoutMinutes: 15,
    pendingSessionMinutes: 10,
    sessionHours: 12,
    platformSessionHours: 8,
    platformIdleMinutes: 60,
    idleMinutes: 120,
  };
}

function derive(master: Buffer, purpose: string): Buffer {
  return Buffer.from(hkdfSync('sha256', master, Buffer.alloc(0), `sesizo:${purpose}`, 32));
}

/** Numele site-ului pentru chei (WebAuthn) și adresele acceptate. */
function webauthnConfig(staffBaseUrl: string, rpId: string | undefined, env: string) {
  const url = new URL(staffBaseUrl);
  const isIp = /^[\d.]+$/.test(url.hostname) || url.hostname.includes(':');
  const id = rpId ?? (isIp ? 'localhost' : url.hostname);
  const origins = [url.origin];
  // Local: aceeași aplicație deschisă ca http://localhost:<port> (pe IP, cheile nu merg).
  if (env !== 'production' && isIp)
    origins.push(`${url.protocol}//localhost${url.port ? `:${url.port}` : ''}`);
  return { rpId: id, origins };
}
