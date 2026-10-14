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
  TRUST_PROXY: bool,
  LOGIN_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(10),
  REPORT_RATE_LIMIT_PER_HOUR: z.coerce.number().int().positive().default(10),
  // Folderul pentru pozele sesizărilor (stocare locală, doar până la alegerea stocării S3 din UE).
  STORAGE_DIR: z.string().min(1).default('../../.data/uploads'),
});

export type AppConfig = {
  env: 'development' | 'test' | 'production';
  productName: string;
  port: number;
  host: string;
  databaseUrl: string;
  totpEncryptionKey: Buffer;
  cookieSecure: boolean;
  trustProxy: boolean;
  loginRateLimitPerMinute: number;
  /** Câte sesizări pe oră se acceptă de la aceeași adresă IP. */
  reportRateLimitPerHour: number;
  storageDir: string;
  /** Încercări greșite (parolă sau cod 2FA) înainte de blocarea temporară a contului. */
  maxFailedLogins: number;
  lockoutMinutes: number;
  /** Cât timp are utilizatorul să introducă codul 2FA după parolă. */
  pendingSessionMinutes: number;
  /** Durata maximă a unei sesiuni active și deconectarea după inactivitate. */
  sessionHours: number;
  idleMinutes: number;
};

export function loadConfig(env: NodeJS.ProcessEnv): AppConfig {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Configurare invalidă (verifică .env):\n${issues.join('\n')}`);
  }
  const e = parsed.data;
  return {
    env: e.NODE_ENV,
    productName: e.PRODUCT_NAME,
    port: e.API_PORT,
    host: e.API_HOST,
    databaseUrl: e.DATABASE_URL_APP,
    totpEncryptionKey: Buffer.from(e.TOTP_ENCRYPTION_KEY, 'base64'),
    // Implicit: cookie-uri doar prin HTTPS, cu excepția dezvoltării locale și a testelor.
    cookieSecure: e.COOKIE_SECURE ?? e.NODE_ENV === 'production',
    trustProxy: e.TRUST_PROXY ?? false,
    loginRateLimitPerMinute: e.LOGIN_RATE_LIMIT_PER_MINUTE,
    reportRateLimitPerHour: e.REPORT_RATE_LIMIT_PER_HOUR,
    storageDir: e.STORAGE_DIR,
    maxFailedLogins: 5,
    lockoutMinutes: 15,
    pendingSessionMinutes: 10,
    sessionHours: 12,
    idleMinutes: 120,
  };
}
