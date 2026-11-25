import { ATTACHMENT_KINDS, REPORT_CHANNELS, REPORT_STATUSES, STAFF_ROLES } from '@sesizo/shared';
import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  boolean,
  check,
  date,
  doublePrecision,
  foreignKey,
  geometry,
  index,
  inet,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';

// Toate tabelele de tenant au RLS activat și forțat.
// Politicile sunt în migrația SQL scrisă de mână (drizzle/*_rls.sql).

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
};

export const staffRole = pgEnum('staff_role', STAFF_ROLES);

export const institutions = pgTable('institutions', {
  id: uuid('id').primaryKey().defaultRandom(),
  // Identificator scurt, folosit în adrese (ex. sesizo.ro/timisoara).
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  // Apare în lista publică de primării (o instituție nouă poate fi pregătită înainte de lansare).
  isListed: boolean('is_listed').notNull().default(true),
  // Suspendată de proprietarul platformei (ex. contract încheiat): nu apare public, personalul
  // nu se mai poate autentifica. Datele rămân neatinse. NULL = activă.
  suspendedAt: timestamp('suspended_at', { withTimezone: true }),
  // Lansată de proprietarul platformei (asistentul „Implementează primărie nouă”). NULL = în
  // pregătire: nu apare public (is_listed = false) și nimeni nu a primit încă invitație.
  launchedAt: timestamp('launched_at', { withTimezone: true }).defaultNow(),
  settings: jsonb('settings').notNull().default({}),
  branding: jsonb('branding').notNull().default({}),
  // Funcțiile pornite/oprite de proprietarul platformei (@sesizo/shared, FEATURES). Cheie lipsă =
  // pornit. Aplicația NU o poate modifica direct: doar prin platform_set_features.
  features: jsonb('features').notNull().default({}),
  ...timestamps,
});

export const departments = pgTable(
  'departments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    email: text('email'),
    ...timestamps,
  },
  (t) => [
    index('departments_institution_idx').on(t.institutionId),
    // Necesar pentru cheile străine compuse (aceeași instituție).
    unique('departments_institution_id_id_key').on(t.institutionId, t.id),
  ],
);

export const categories = pgTable(
  'categories',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    // Exemple afișate cetățeanului, ex. „Gropi, trotuare”.
    examples: text('examples'),
    defaultDepartmentId: uuid('default_department_id'),
    // Termen (SLA) în ore. Maxim 30 de zile (OG 27/2002).
    slaHours: integer('sla_hours').notNull(),
    // Ordinea în care apar categoriile cetățeanului (configurabilă de admin, Pasul 4).
    position: integer('position').notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),
    ...timestamps,
  },
  (t) => [
    index('categories_institution_idx').on(t.institutionId),
    // Departamentul implicit trebuie să fie din aceeași instituție.
    foreignKey({
      name: 'categories_default_department_same_institution_fk',
      columns: [t.institutionId, t.defaultDepartmentId],
      foreignColumns: [departments.institutionId, departments.id],
    }).onDelete('restrict'),
    check('categories_sla_hours_range', sql`${t.slaHours} > 0 AND ${t.slaHours} <= 720`),
    // Pentru cheile străine compuse (sesizarea folosește o categorie din aceeași instituție).
    unique('categories_institution_id_id_key').on(t.institutionId, t.id),
  ],
);

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    // super_admin aparține instituției interne „Platformă” (PLATFORM_INSTITUTION_ID).
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id, { onDelete: 'restrict' }),
    role: staffRole('role').notNull(),
    // Echipa din care face parte (pentru executanți): vede lucrările departamentului.
    departmentId: uuid('department_id'),
    name: text('name').notNull(),
    email: text('email').notNull(),
    phone: text('phone'),
    isActive: boolean('is_active').notNull().default(true),
    // Hash argon2id; niciodată parola în clar. NULL = contul nu are încă parolă.
    passwordHash: text('password_hash'),
    // Secretul 2FA (TOTP), criptat cu AES-256-GCM (cheie din configurare).
    totpSecretEnc: text('totp_secret_enc'),
    // Secret generat în timpul activării 2FA, până la confirmarea primului cod.
    totpPendingSecretEnc: text('totp_pending_secret_enc'),
    totpEnabledAt: timestamp('totp_enabled_at', { withTimezone: true }),
    // Ultimul interval TOTP folosit: un cod nu poate fi refolosit.
    totpLastUsedStep: bigint('totp_last_used_step', { mode: 'number' }),
    failedLoginCount: integer('failed_login_count').notNull().default(0),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    // Contul de suport al platformei (unul per instituție): admin fără parolă, folosit doar prin
    // „Intră ca suport” de proprietarul platformei. Nu primește emailuri, nu apare la alocare.
    isSupport: boolean('is_support').notNull().default(false),
    ...timestamps,
  },
  (t) => [
    index('users_institution_idx').on(t.institutionId),
    // Un email apare o singură dată (fără diferențe de litere mari/mici).
    uniqueIndex('users_email_lower_key').on(sql`lower(${t.email})`),
    foreignKey({
      name: 'users_department_same_institution_fk',
      columns: [t.institutionId, t.departmentId],
      foreignColumns: [departments.institutionId, departments.id],
    }).onDelete('set null'),
    check(
      'users_support_is_passwordless_admin',
      sql`NOT ${t.isSupport} OR (${t.role} = 'admin' AND ${t.passwordHash} IS NULL)`,
    ),
    check(
      'users_institution_matches_role',
      sql`(${t.role} = 'super_admin') = (${t.institutionId} = '00000000-0000-4000-8000-000000000001'::uuid)`,
    ),
  ],
);

// Etapele unei sesiuni: după parolă, sesiunea așteaptă 2FA; abia apoi devine activă.
export const SESSION_STATES = ['mfa_required', 'mfa_setup_required', 'active'] as const;
export type SessionState = (typeof SESSION_STATES)[number];
export const sessionState = pgEnum('session_state', SESSION_STATES);

export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    // SHA-256 (hex) al token-ului din cookie; token-ul în clar nu se salvează.
    tokenHash: text('token_hash').notNull().unique(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id, { onDelete: 'restrict' }),
    state: sessionState('state').notNull(),
    mfaFailedAttempts: integer('mfa_failed_attempts').notNull().default(0),
    ipAddress: inet('ip_address'),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    // Modul suport: proprietarul platformei care a intrat și motivul (vizibile în jurnal).
    supportBy: uuid('support_by').references(() => users.id, { onDelete: 'set null' }),
    supportReason: text('support_reason'),
    // Cheia de securitate (WebAuthn): provocarea în curs și până când e valabilă.
    webauthnChallenge: text('webauthn_challenge'),
    webauthnChallengeExpiresAt: timestamp('webauthn_challenge_expires_at', { withTimezone: true }),
    // Ultima confirmare a identității (2FA la intrare sau din nou, pentru acțiuni periculoase).
    reauthAt: timestamp('reauth_at', { withTimezone: true }),
  },
  (t) => [
    index('sessions_user_idx').on(t.userId),
    index('sessions_institution_idx').on(t.institutionId),
  ],
);

/**
 * Cheile de securitate (passkeys, WebAuthn) ale personalului: amprentă, Face ID, cheie fizică.
 * Nu se pot fura prin phishing. Se păstrează doar cheia publică.
 */
export const userPasskeys = pgTable(
  'user_passkeys',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id, { onDelete: 'restrict' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    // Identificatorul cheii (base64url), unic pe toată platforma.
    credentialId: text('credential_id').notNull().unique(),
    // Cheia publică (COSE, base64url) și contorul de semnături (detectează cheile clonate).
    publicKey: text('public_key').notNull(),
    counter: bigint('counter', { mode: 'number' }).notNull().default(0),
    transports: text('transports').array(),
    // Numele dat de persoană (ex. „MacBook”, „YubiKey”).
    name: text('name').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  },
  (t) => [index('user_passkeys_user_idx').on(t.userId)],
);

/**
 * Codurile de recuperare 2FA: pentru intrarea fără telefon. Fiecare se folosește o singură dată.
 * În bază stă doar amprenta (HMAC cu o cheie a serverului), nu codul.
 */
export const userRecoveryCodes = pgTable(
  'user_recovery_codes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id, { onDelete: 'restrict' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    codeHash: text('code_hash').notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('user_recovery_codes_user_hash_key').on(t.userId, t.codeHash)],
);

// Dispozitivele (browserele) de pe care a intrat fiecare persoană: o intrare de pe unul nou
// trimite o alertă pe email. Cookie-ul „did” din browser are un cod aleator; aici stă doar
// amprenta lui (SHA-256), deci baza de date nu poate fi folosită pentru a „imita” un dispozitiv.
export const knownDevices = pgTable(
  'known_devices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id, { onDelete: 'restrict' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    // Rezumatul browserului (ex. „Chrome pe macOS”), pentru email și pentru persoană.
    label: text('label').notNull(),
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique('known_devices_user_token_key').on(t.userId, t.tokenHash)],
);

// Jurnal de audit: doar adăugare (aplicația nu are drept de UPDATE/DELETE).
export const auditLog = pgTable(
  'audit_log',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    institutionId: uuid('institution_id').references(() => institutions.id, {
      onDelete: 'restrict',
    }),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id'),
    metadata: jsonb('metadata').notNull().default({}),
    ipAddress: inet('ip_address'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    // Lanțul de amprente (completat de baza de date la finalul tranzacției, vezi 0053_audit_chain):
    // autorul fixat la scriere, ordinea în lanț, amprenta rândului anterior și a acestui rând.
    actorSnapshot: uuid('actor_snapshot'),
    chainSeq: bigint('chain_seq', { mode: 'number' }),
    prevHash: text('prev_hash'),
    rowHash: text('row_hash'),
  },
  (t) => [
    index('audit_log_institution_created_idx').on(t.institutionId, t.createdAt),
    uniqueIndex('audit_log_chain_idx')
      .on(t.institutionId, t.chainSeq)
      .where(sql`chain_seq IS NOT NULL`),
  ],
);

// ---------- Conturile cetățenilor ----------

/*
 * Contul de cetățean (opțional): istoricul sesizărilor la toate primăriile, puncte și nivel.
 * Complet separat de conturile personalului (alt tabel, altă sesiune, alt cookie): un cont de
 * cetățean nu poate intra niciodată în panou. Rândurile țin de instituția internă „Platformă”
 * (contul trece peste mai multe primării); primăriile nu văd aceste tabele.
 */
const platformOnly = (table: string, column: AnyPgColumn) =>
  check(`${table}_platform_only`, sql`${column} = '00000000-0000-4000-8000-000000000001'::uuid`);

export const citizenAccounts = pgTable(
  'citizen_accounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    institutionId: uuid('institution_id')
      .notNull()
      .default('00000000-0000-4000-8000-000000000001')
      .references(() => institutions.id, { onDelete: 'restrict' }),
    email: text('email').notNull(),
    // Numele afișat în cont (poate fi și o poreclă).
    name: text('name').notNull(),
    // Hash argon2id; niciodată parola în clar.
    passwordHash: text('password_hash').notNull(),
    // Contul devine activ abia după clicul din emailul de confirmare.
    emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
    failedLoginCount: integer('failed_login_count').notNull().default(0),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    // Ultima activitate (intrare sau sesizare): contul nefolosit 2 ani se șterge automat.
    lastActiveAt: timestamp('last_active_at', { withTimezone: true }).notNull().defaultNow(),
    // Emailul „contul tău va fi șters peste o lună” a plecat (o singură dată pe perioadă).
    deletionWarnedAt: timestamp('deletion_warned_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('citizen_accounts_email_lower_key').on(sql`lower(${t.email})`),
    platformOnly('citizen_accounts', t.institutionId),
    check('citizen_accounts_name_length', sql`char_length(${t.name}) BETWEEN 2 AND 60`),
  ],
);

export const citizenSessions = pgTable(
  'citizen_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    institutionId: uuid('institution_id')
      .notNull()
      .default('00000000-0000-4000-8000-000000000001')
      .references(() => institutions.id, { onDelete: 'restrict' }),
    // SHA-256 al token-ului din cookie; token-ul în clar nu se salvează.
    tokenHash: text('token_hash').notNull().unique(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => citizenAccounts.id, { onDelete: 'cascade' }),
    ipAddress: inet('ip_address'),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => [
    index('citizen_sessions_account_idx').on(t.accountId),
    platformOnly('citizen_sessions', t.institutionId),
  ],
);

/**
 * Linkurile trimise pe email: confirmarea contului, „Am uitat parola” și intrarea fără parolă.
 * Fiecare se folosește o singură dată; în bază rămâne doar hash-ul.
 */
export const CITIZEN_TOKEN_PURPOSES = ['verify', 'reset', 'login'] as const;
export type CitizenTokenPurpose = (typeof CITIZEN_TOKEN_PURPOSES)[number];

export const citizenTokens = pgTable(
  'citizen_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    institutionId: uuid('institution_id')
      .notNull()
      .default('00000000-0000-4000-8000-000000000001')
      .references(() => institutions.id, { onDelete: 'restrict' }),
    accountId: uuid('account_id')
      .notNull()
      .references(() => citizenAccounts.id, { onDelete: 'cascade' }),
    purpose: text('purpose', { enum: CITIZEN_TOKEN_PURPOSES }).notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('citizen_tokens_account_idx').on(t.accountId, t.purpose, t.createdAt),
    platformOnly('citizen_tokens', t.institutionId),
    check('citizen_tokens_purpose', sql`${t.purpose} in ('verify', 'reset', 'login')`),
  ],
);

// ---------- Sesizări ----------

export const reportStatus = pgEnum('report_status', REPORT_STATUSES);
export const citizenFeedback = pgEnum('citizen_feedback', ['satisfied', 'unsatisfied']);
export const attachmentKind = pgEnum('attachment_kind', ATTACHMENT_KINDS);

export const reports = pgTable(
  'reports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id, { onDelete: 'restrict' }),
    // Numărul sesizării, afișat cetățeanului: „SZ-2026-000123” (pe instituție și an).
    // Nu e secret: urmărirea de către cetățean va folosi alt mecanism (Pasul 2).
    code: text('code').notNull(),
    categoryId: uuid('category_id').notNull(),
    status: reportStatus('status').notNull().default('new'),
    description: text('description'),
    // Punct (longitudine, latitudine) în WGS84 – PostGIS, pentru hartă, duplicate și heatmap.
    location: geometry('location', { type: 'point', mode: 'xy', srid: 4326 }).notNull(),
    // Date personale: nu se afișează niciodată public. Verificarea vine la Pasul 2.
    reporterEmail: text('reporter_email'),
    // Numele cetățeanului, opțional (îl vede doar personalul). Se șterge odată cu emailul.
    reporterName: text('reporter_name'),
    // Telefonul cetățeanului (doar la sesizările primite de funcționar), opțional, normalizat
    // (cifre, cu „+” la început dacă e cazul). Se șterge odată cu emailul.
    reporterPhone: text('reporter_phone'),
    // Calea: „online” (portal) sau primită de funcționar (telefon, ghișeu, hârtie, email).
    channel: text('channel', { enum: REPORT_CHANNELS }).notNull().default('online'),
    // Funcționarul care a introdus sesizarea în panou (doar la cele primite de funcționar).
    createdByUserId: uuid('created_by_user_id'),
    // Adresă sau reper scris de cetățean (opțional). Adresa automată vine odată cu geocodarea.
    addressText: text('address_text'),
    // Titlu scurt pus de operator la validare (ex. „Groapă în carosabil”).
    title: text('title'),
    // Alocare: departamentul și (opțional) persoana responsabilă, din aceeași instituție.
    departmentId: uuid('department_id'),
    assigneeId: uuid('assignee_id'),
    // Instituția către care a fost redirecționată (ex. „Compania de Apă”), afișată cetățeanului.
    redirectedTo: text('redirected_to'),
    // Termen calculat din SLA-ul categoriei la momentul primirii.
    dueAt: timestamp('due_at', { withTimezone: true }).notNull(),
    // Pe harta publică: devine „true” automat la validare (moderare de către operator);
    // „false” la respingere, redirecționare sau îmbinare. Operatorul o poate ascunde oricând.
    isPublic: boolean('is_public').notNull().default(false),
    duplicateOf: uuid('duplicate_of'),
    // Părerea cetățeanului după rezolvare: mulțumit → închisă; nemulțumit → redeschisă.
    citizenFeedback: citizenFeedback('citizen_feedback'),
    citizenFeedbackAt: timestamp('citizen_feedback_at', { withTimezone: true }),
    // Numărul de înregistrare oficial (registrul instituției) și data înregistrării (ziua din România).
    registrationNumber: integer('registration_number'),
    registrationDate: date('registration_date', { mode: 'string' }),
    // Cetățeanul a confirmat emailul (clic în emailul de confirmare). Până atunci sesizarea e
    // „neconfirmată”: fără număr de înregistrare și fără alte emailuri către adresa scrisă.
    // Trimisă din cont sau introdusă de funcționar: completat de la început (înregistrată pe loc).
    emailConfirmedAt: timestamp('email_confirmed_at', { withTimezone: true }),
    // Datele personale ale cetățeanului au fost șterse (la cerere sau după perioada de păstrare).
    // Sesizarea rămâne, anonimă, pentru evidența instituției.
    personalDataRemovedAt: timestamp('personal_data_removed_at', { withTimezone: true }),
    // Contul de cetățean al autorului (dacă are). Primăria nu vede nimic din cont, doar
    // sesizarea; la ștergerea contului legătura dispare.
    citizenAccountId: uuid('citizen_account_id').references(() => citizenAccounts.id, {
      onDelete: 'set null',
    }),
    ...timestamps,
  },
  (t) => [
    index('reports_citizen_account_idx')
      .on(t.citizenAccountId)
      .where(sql`${t.citizenAccountId} IS NOT NULL`),
    index('reports_institution_created_idx').on(t.institutionId, t.createdAt),
    // Cererile de date personale după telefon (sesizările primite de funcționar).
    index('reports_reporter_phone_idx')
      .on(t.institutionId, t.reporterPhone)
      .where(sql`${t.reporterPhone} IS NOT NULL`),
    // Curățarea sesizărilor neconfirmate (după 72 de ore).
    index('reports_unconfirmed_idx')
      .on(t.institutionId, t.createdAt)
      .where(sql`${t.emailConfirmedAt} IS NULL AND ${t.status} = 'new'`),
    index('reports_location_idx').using('gist', t.location),
    unique('reports_institution_id_id_key').on(t.institutionId, t.id),
    unique('reports_institution_code_key').on(t.institutionId, t.code),
    // Un număr de înregistrare apare o singură dată pe an, în registrul instituției.
    uniqueIndex('reports_registration_key').on(
      t.institutionId,
      sql`date_part('year', ${t.registrationDate})`,
      t.registrationNumber,
    ),
    foreignKey({
      name: 'reports_category_same_institution_fk',
      columns: [t.institutionId, t.categoryId],
      foreignColumns: [categories.institutionId, categories.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'reports_department_same_institution_fk',
      columns: [t.institutionId, t.departmentId],
      foreignColumns: [departments.institutionId, departments.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'reports_assignee_same_institution_fk',
      columns: [t.institutionId, t.assigneeId],
      foreignColumns: [users.institutionId, users.id],
    }).onDelete('restrict'),
    index('reports_assignee_idx').on(t.assigneeId),
    foreignKey({
      name: 'reports_created_by_same_institution_fk',
      columns: [t.institutionId, t.createdByUserId],
      foreignColumns: [users.institutionId, users.id],
    }).onDelete('restrict'),
    check('reports_channel', sql`${t.channel} IN ('online','phone','counter','paper','email')`),
    // Online: fără funcționar și fără telefon; primită de funcționar: cu funcționarul care a introdus-o.
    check(
      'reports_channel_staff',
      sql`(${t.channel} = 'online' AND ${t.createdByUserId} IS NULL AND ${t.reporterPhone} IS NULL) OR (${t.channel} <> 'online' AND ${t.createdByUserId} IS NOT NULL)`,
    ),
    check(
      'reports_reporter_phone_format',
      sql`${t.reporterPhone} IS NULL OR ${t.reporterPhone} ~ '^[+]?[0-9]{6,15}$'`,
    ),
    check('reports_title_length', sql`${t.title} IS NULL OR char_length(${t.title}) <= 120`),
    check(
      'reports_reporter_name_length',
      sql`${t.reporterName} IS NULL OR char_length(${t.reporterName}) <= 100`,
    ),
    foreignKey({
      name: 'reports_duplicate_same_institution_fk',
      columns: [t.institutionId, t.duplicateOf],
      foreignColumns: [t.institutionId, t.id],
    }).onDelete('restrict'),
    check(
      'reports_description_length',
      sql`${t.description} IS NULL OR char_length(${t.description}) <= 2000`,
    ),
    check(
      'reports_address_text_length',
      sql`${t.addressText} IS NULL OR char_length(${t.addressText}) <= 200`,
    ),
  ],
);

// Numerotarea sesizărilor: un contor pe instituție și an (SZ-2026-000001, SZ-2026-000002…).
export const reportCounters = pgTable(
  'report_counters',
  {
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id, { onDelete: 'restrict' }),
    year: integer('year').notNull(),
    lastNumber: integer('last_number').notNull(),
  },
  (t) => [primaryKey({ columns: [t.institutionId, t.year] })],
);

/**
 * Registrul de intrare al fiecărei instituții, pe an: numărul de înregistrare oficial
 * („Nr. 12345 / 21.10.2026”). Separat de codul sesizării: adminul poate porni anul de la
 * alt număr (ex. după numerele date deja de registratură pe hârtie).
 */
export const registrationCounters = pgTable(
  'registration_counters',
  {
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id, { onDelete: 'restrict' }),
    year: integer('year').notNull(),
    lastNumber: integer('last_number').notNull(),
  },
  (t) => [primaryKey({ columns: [t.institutionId, t.year] })],
);

/**
 * Comparația anonimă „Cum stați față de alții”: pragurile platformei pentru câțiva indicatori
 * (fără institution_id, fără nume; doar medii și praguri de 25/50/75%). Se recalculează zilnic.
 */
export const platformBenchmarks = pgTable('platform_benchmarks', {
  metric: text('metric').primaryKey(),
  // Câte instituții au contribuit (comparația apare doar de la 3 în sus).
  institutions: integer('institutions').notNull(),
  mean: doublePrecision('mean').notNull(),
  p25: doublePrecision('p25').notNull(),
  p50: doublePrecision('p50').notNull(),
  p75: doublePrecision('p75').notNull(),
  computedAt: timestamp('computed_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Scorul de sănătate al instituției, o dată pe zi (istoricul din tabloul platformei). */
export const institutionHealthDaily = pgTable(
  'institution_health_daily',
  {
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id, { onDelete: 'restrict' }),
    day: date('day', { mode: 'string' }).notNull(),
    score: integer('score').notNull(),
  },
  (t) => [primaryKey({ columns: [t.institutionId, t.day] })],
);

export const attachments = pgTable(
  'attachments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id, { onDelete: 'restrict' }),
    reportId: uuid('report_id').notNull(),
    kind: attachmentKind('kind').notNull(),
    // NULL = cetățeanul; altfel membrul personalului (ex. executantul care a făcut poza „după”).
    uploadedBy: uuid('uploaded_by').references(() => users.id, { onDelete: 'set null' }),
    // Cheia fișierului în stocare (disc local acum; stocare S3 în UE mai târziu).
    storageKey: text('storage_key').notNull().unique(),
    contentType: text('content_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('attachments_report_idx').on(t.reportId),
    foreignKey({
      name: 'attachments_report_same_institution_fk',
      columns: [t.institutionId, t.reportId],
      foreignColumns: [reports.institutionId, reports.id],
    }).onDelete('cascade'),
  ],
);

// Fiecare schimbare de status: cine, când, notă. Doar adăugare.
export const reportStatusHistory = pgTable(
  'report_status_history',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id, { onDelete: 'restrict' }),
    reportId: uuid('report_id').notNull(),
    fromStatus: reportStatus('from_status'),
    toStatus: reportStatus('to_status').notNull(),
    // NULL = cetățeanul (la trimitere) sau sistemul.
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    // Notă internă (doar personalul o vede).
    note: text('note'),
    // Mesaj pentru cetățean (ex. motivul respingerii), afișat pe pagina de urmărire.
    publicNote: text('public_note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('report_status_history_report_idx').on(t.reportId, t.createdAt),
    foreignKey({
      name: 'report_status_history_report_same_institution_fk',
      columns: [t.institutionId, t.reportId],
      foreignColumns: [reports.institutionId, reports.id],
    }).onDelete('cascade'),
  ],
);

// Răspunsuri-șablon: texte pregătite pentru mesajele către cetățean.
export const responseTemplates = pgTable(
  'response_templates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id, { onDelete: 'restrict' }),
    title: text('title').notNull(),
    body: text('body').notNull(),
    position: integer('position').notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),
    ...timestamps,
  },
  (t) => [index('response_templates_institution_idx').on(t.institutionId)],
);

// ---------- Verificarea emailului și notificări ----------

/**
 * Cod de verificare trimis pe email înainte de trimiterea sesizării (email obligatoriu, verificat).
 * Codul și token-ul se păstrează doar ca hash.
 */
export const emailVerifications = pgTable(
  'email_verifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id, { onDelete: 'restrict' }),
    email: text('email').notNull(),
    codeHash: text('code_hash').notNull(),
    attempts: integer('attempts').notNull().default(0),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    // După codul corect: token de unică folosință pentru trimiterea sesizării.
    tokenHash: text('token_hash').unique(),
    tokenExpiresAt: timestamp('token_expires_at', { withTimezone: true }),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('email_verifications_email_idx').on(t.institutionId, t.email, t.createdAt)],
);

// „queued” = rezervat (cu cheie de unicitate) înainte de trimitere; „bounced” = adresa a respins
// emailul (semnalat de furnizorul de email, când îl avem).
export const NOTIFICATION_STATUSES = ['sent', 'failed', 'queued', 'bounced'] as const;
// Mesajele tranzacționale (legate de o acțiune a cetățeanului) și cele informative (anunțuri,
// memento-uri), păstrate separat din prima zi: acordul și dezabonarea privesc doar informativele.
export const NOTIFICATION_CATEGORIES = ['transactional', 'informative'] as const;
export const notificationStatus = pgEnum('notification_status', NOTIFICATION_STATUSES);

/** Fiecare email trimis (sau eșuat): pentru verificare, retrimitere și jurnal. */
export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id, { onDelete: 'restrict' }),
    reportId: uuid('report_id'),
    channel: text('channel').notNull().default('email'),
    // Ce fel de mesaj: email_code, report_received, status_assigned, status_resolved etc.
    kind: text('kind').notNull(),
    recipient: text('recipient').notNull(),
    status: notificationStatus('status').notNull(),
    category: text('category', { enum: NOTIFICATION_CATEGORIES })
      .notNull()
      .default('transactional'),
    // Același mesaj nu pleacă de două ori (ex. „appointment:<id>:reminder24”).
    dedupeKey: text('dedupe_key'),
    error: text('error'),
    // Pentru retrimitere: conținutul se păstrează DOAR cât timp emailul n-a plecat (apoi se șterge).
    subject: text('subject'),
    bodyText: text('body_text'),
    bodyHtml: text('body_html'),
    attempts: integer('attempts').notNull().default(1),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('notifications_report_idx').on(t.reportId),
    uniqueIndex('notifications_dedupe_key')
      .on(t.institutionId, t.dedupeKey)
      .where(sql`${t.dedupeKey} IS NOT NULL`),
    index('notifications_institution_created_idx').on(t.institutionId, t.createdAt),
    check('notifications_category', sql`${t.category} in ('transactional', 'informative')`),
    foreignKey({
      name: 'notifications_report_same_institution_fk',
      columns: [t.institutionId, t.reportId],
      foreignColumns: [reports.institutionId, reports.id],
    }).onDelete('cascade'),
  ],
);

// ---------- Termene ----------

export const DEADLINE_ALERT_KINDS = ['due_soon', 'overdue'] as const;
export const deadlineAlertKind = pgEnum('deadline_alert_kind', DEADLINE_ALERT_KINDS);

/** Alertele de termen deja trimise: fiecare tip o singură dată pe sesizare. */
export const deadlineAlerts = pgTable(
  'deadline_alerts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id, { onDelete: 'restrict' }),
    reportId: uuid('report_id').notNull(),
    kind: deadlineAlertKind('kind').notNull(),
    // Termenul la momentul alertei: dacă termenul se schimbă, se poate trimite o alertă nouă.
    dueAt: timestamp('due_at', { withTimezone: true }).notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('deadline_alerts_report_kind_due_key').on(t.reportId, t.kind, t.dueAt),
    foreignKey({
      name: 'deadline_alerts_report_same_institution_fk',
      columns: [t.institutionId, t.reportId],
      foreignColumns: [reports.institutionId, reports.id],
    }).onDelete('cascade'),
  ],
);

/** Rezumatul zilnic (sesizări cu termen depășit), trimis o dată pe zi pe instituție. */
export const dailyDigests = pgTable(
  'daily_digests',
  {
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id, { onDelete: 'restrict' }),
    // Ziua din România (ex. 2026-10-15).
    day: text('day').notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.institutionId, t.day] })],
);

// Notițe interne pe sesizare (ex. de la echipa din teren). Doar adăugare.
export const reportNotes = pgTable(
  'report_notes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id, { onDelete: 'restrict' }),
    reportId: uuid('report_id').notNull(),
    // NULL = cetățeanul (ex. comentariul la „Nemulțumit”).
    authorUserId: uuid('author_user_id').references(() => users.id, { onDelete: 'set null' }),
    text: text('text').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('report_notes_report_idx').on(t.reportId, t.createdAt),
    foreignKey({
      name: 'report_notes_report_same_institution_fk',
      columns: [t.institutionId, t.reportId],
      foreignColumns: [reports.institutionId, reports.id],
    }).onDelete('cascade'),
    check('report_notes_text_length', sql`char_length(${t.text}) BETWEEN 1 AND 2000`),
  ],
);

// ---------- Invitații pentru conturi noi ----------

/**
 * Invitația unui funcționar nou: link pe email (valabil 7 zile), cu care își alege singur parola.
 * Adminul nu află niciodată parola altcuiva. Token-ul se păstrează doar ca hash.
 */
export const userInvitations = pgTable(
  'user_invitations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id, { onDelete: 'restrict' }),
    userId: uuid('user_id').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    // „invite” = cont nou (7 zile); „reset” = „Am uitat parola” (o oră).
    purpose: text('purpose', { enum: ['invite', 'reset'] })
      .notNull()
      .default('invite'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('user_invitations_user_idx').on(t.userId),
    foreignKey({
      name: 'user_invitations_user_same_institution_fk',
      columns: [t.institutionId, t.userId],
      foreignColumns: [users.institutionId, users.id],
    }).onDelete('cascade'),
  ],
);

/**
 * Schimbarea emailului unui cont: noua adresă devine valabilă doar după ce persoana apasă linkul
 * primit pe ea (24 de ore, o singură dată). În bază rămâne doar hash-ul token-ului.
 */
export const emailChanges = pgTable(
  'email_changes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id, { onDelete: 'restrict' }),
    userId: uuid('user_id').notNull(),
    newEmail: text('new_email').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    // Sesiunea din care s-a cerut schimbarea: rămâne deschisă; celelalte se închid la confirmare.
    sessionId: uuid('session_id'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('email_changes_user_idx').on(t.userId),
    foreignKey({
      name: 'email_changes_user_same_institution_fk',
      columns: [t.institutionId, t.userId],
      foreignColumns: [users.institutionId, users.id],
    }).onDelete('cascade'),
  ],
);

/**
 * Susținătorii unei sesizări: cetățeni care au spus „E aceeași problemă” (email verificat).
 * Primesc noutățile pe email și un link de urmărire doar pentru citit (fără poza și textul autorului).
 * Un email contează o singură dată pentru o sesizare.
 */
export const reportSupporters = pgTable(
  'report_supporters',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id, { onDelete: 'restrict' }),
    reportId: uuid('report_id').notNull(),
    // Date personale: nu se afișează nicăieri public și nici personalului (doar numărul lor).
    email: text('email').notNull(),
    // Contul de cetățean al susținătorului (dacă are).
    citizenAccountId: uuid('citizen_account_id').references(() => citizenAccounts.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('report_supporters_report_email_key').on(t.reportId, t.email),
    foreignKey({
      name: 'report_supporters_report_same_institution_fk',
      columns: [t.institutionId, t.reportId],
      foreignColumns: [reports.institutionId, reports.id],
    }).onDelete('cascade'),
  ],
);

/**
 * Cererile de demonstrație trimise din formularul site-ului de prezentare.
 * Țin de platformă (instituția internă „Platformă”), nu de vreo instituție client;
 * le văd doar proprietarii platformei. Se șterg automat după un an (vezi PrivacyService).
 */
export const demoRequests = pgTable(
  'demo_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    organization: text('organization').notNull(),
    // Ce fel de organizație: instituție publică, asociație / administrare, afacere sau altceva.
    orgType: text('org_type').notNull().default('other'),
    email: text('email').notNull(),
    phone: text('phone'),
    message: text('message'),
    // Momentul în care persoana a confirmat că a citit politica de confidențialitate.
    consentAt: timestamp('consent_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    // Marcată „rezolvată” de un proprietar al platformei (a fost contactată persoana).
    handledAt: timestamp('handled_at', { withTimezone: true }),
    handledBy: uuid('handled_by').references(() => users.id, { onDelete: 'set null' }),
  },
  (t) => [
    check(
      'demo_requests_org_type',
      sql`${t.orgType} in ('public', 'association', 'business', 'other')`,
    ),
    check(
      'demo_requests_platform_only',
      sql`${t.institutionId} = '00000000-0000-4000-8000-000000000001'::uuid`,
    ),
  ],
);

// ---------- Programări online (ghișeu și audiențe) ----------
// Specificația: docs/spec-programari.md. Funcția se pornește pe instituție (Platformă → Funcții).

/** Ce se poate programa (ex. „Stare civilă – ridicare act”, „Audiență la primar”). */
export const appointmentServices = pgTable(
  'appointment_services',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id, { onDelete: 'restrict' }),
    // Departamentul serviciului: operatorul vede doar programările departamentului lui.
    departmentId: uuid('department_id').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    durationMinutes: integer('duration_minutes').notNull(),
    // „Ce trebuie adus”, câte un rând.
    bring: text('bring')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    // Ex. audiențele: primăria aprobă fiecare programare.
    requiresApproval: boolean('requires_approval').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    position: integer('position').notNull().default(0),
    ...timestamps,
  },
  (t) => [
    index('appointment_services_institution_idx').on(t.institutionId),
    unique('appointment_services_institution_id_id_key').on(t.institutionId, t.id),
    foreignKey({
      name: 'appointment_services_department_same_institution_fk',
      columns: [t.institutionId, t.departmentId],
      foreignColumns: [departments.institutionId, departments.id],
    }).onDelete('restrict'),
    check(
      'appointment_services_duration',
      sql`${t.durationMinutes} BETWEEN 5 AND 240 AND ${t.durationMinutes} % 5 = 0`,
    ),
    check('appointment_services_name_length', sql`char_length(${t.name}) BETWEEN 2 AND 120`),
  ],
);

/** Ghișeul sau biroul unde se primesc oamenii: o persoană o dată. */
export const appointmentDesks = pgTable(
  'appointment_desks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    // Unde se află (ex. „Parter, Str. Primăriei 1”), apare în emailuri.
    location: text('location'),
    isActive: boolean('is_active').notNull().default(true),
    ...timestamps,
  },
  (t) => [
    index('appointment_desks_institution_idx').on(t.institutionId),
    unique('appointment_desks_institution_id_id_key').on(t.institutionId, t.id),
  ],
);

/** La ce ghișee se face un serviciu (câte ghișee, atâtea programări în aceeași oră). */
export const appointmentServiceDesks = pgTable(
  'appointment_service_desks',
  {
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id, { onDelete: 'restrict' }),
    serviceId: uuid('service_id').notNull(),
    deskId: uuid('desk_id').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.serviceId, t.deskId] }),
    foreignKey({
      name: 'appointment_service_desks_service_fk',
      columns: [t.institutionId, t.serviceId],
      foreignColumns: [appointmentServices.institutionId, appointmentServices.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'appointment_service_desks_desk_fk',
      columns: [t.institutionId, t.deskId],
      foreignColumns: [appointmentDesks.institutionId, appointmentDesks.id],
    }).onDelete('cascade'),
  ],
);

/**
 * Programul săptămânal al unui ghișeu: zi (1 = luni … 7 = duminică) și interval, în minute de la
 * miezul nopții, ora României. Mai multe rânduri pe zi = pauze (ex. 08:30–12:00 și 13:00–15:30).
 */
export const appointmentHours = pgTable(
  'appointment_hours',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id, { onDelete: 'restrict' }),
    deskId: uuid('desk_id').notNull(),
    weekday: integer('weekday').notNull(),
    startMinute: integer('start_minute').notNull(),
    endMinute: integer('end_minute').notNull(),
  },
  (t) => [
    index('appointment_hours_desk_idx').on(t.deskId, t.weekday),
    foreignKey({
      name: 'appointment_hours_desk_fk',
      columns: [t.institutionId, t.deskId],
      foreignColumns: [appointmentDesks.institutionId, appointmentDesks.id],
    }).onDelete('cascade'),
    check('appointment_hours_weekday', sql`${t.weekday} BETWEEN 1 AND 7`),
    check(
      'appointment_hours_range',
      sql`${t.startMinute} >= 0 AND ${t.endMinute} <= 1440 AND ${t.startMinute} < ${t.endMinute}`,
    ),
  ],
);

/**
 * Excepții pe dată (ora României): închis toată ziua (sărbătoare, concediu) sau alt program în acea
 * zi. Fără ghișeu = toată instituția. Sărbătorile le introduce administratorul.
 */
export const appointmentExceptions = pgTable(
  'appointment_exceptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id, { onDelete: 'restrict' }),
    deskId: uuid('desk_id'),
    day: date('day', { mode: 'string' }).notNull(),
    // „closed” = închis; „hours” = în ziua aceea se lucrează doar în intervalul dat.
    kind: text('kind', { enum: ['closed', 'hours'] }).notNull(),
    startMinute: integer('start_minute'),
    endMinute: integer('end_minute'),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('appointment_exceptions_day_idx').on(t.institutionId, t.day),
    foreignKey({
      name: 'appointment_exceptions_desk_fk',
      columns: [t.institutionId, t.deskId],
      foreignColumns: [appointmentDesks.institutionId, appointmentDesks.id],
    }).onDelete('cascade'),
    check('appointment_exceptions_kind', sql`${t.kind} in ('closed', 'hours')`),
    check(
      'appointment_exceptions_hours',
      sql`(${t.kind} = 'closed' AND ${t.startMinute} IS NULL AND ${t.endMinute} IS NULL) OR (${t.kind} = 'hours' AND ${t.startMinute} >= 0 AND ${t.endMinute} <= 1440 AND ${t.startMinute} < ${t.endMinute})`,
    ),
  ],
);

/** Intervale blocate de personal (ședință, pauză): nimeni nu se poate programa atunci. */
export const appointmentBlocks = pgTable(
  'appointment_blocks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id, { onDelete: 'restrict' }),
    deskId: uuid('desk_id').notNull(),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    // Motiv intern (nu îl vede cetățeanul).
    reason: text('reason'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('appointment_blocks_desk_idx').on(t.deskId, t.startsAt),
    foreignKey({
      name: 'appointment_blocks_desk_fk',
      columns: [t.institutionId, t.deskId],
      foreignColumns: [appointmentDesks.institutionId, appointmentDesks.id],
    }).onDelete('cascade'),
    check('appointment_blocks_range', sql`${t.startsAt} < ${t.endsAt}`),
  ],
);

export const APPOINTMENT_STATUSES = [
  'pending_confirm',
  'awaiting_approval',
  'confirmed',
  'cancelled_by_citizen',
  'cancelled_by_staff',
  'completed',
  'no_show',
  'expired',
] as const;
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];
export const appointmentStatus = pgEnum('appointment_status', APPOINTMENT_STATUSES);

/**
 * O programare. Pe același ghișeu, două programări care țin ora (rezervate, de aprobat, confirmate)
 * nu se pot suprapune: regulă în baza de date (vezi migrația *_appointments_rls.sql), deci două
 * persoane care apasă în aceeași clipă nu pot primi aceeași oră.
 */
export const appointments = pgTable(
  'appointments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id, { onDelete: 'restrict' }),
    // Numărul programării, afișat cetățeanului: „P-2026-000214”.
    code: text('code').notNull(),
    serviceId: uuid('service_id').notNull(),
    deskId: uuid('desk_id').notNull(),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    status: appointmentStatus('status').notNull().default('pending_confirm'),
    // Ora e ținută până atunci (30 de minute) dacă emailul nu e confirmat.
    holdExpiresAt: timestamp('hold_expires_at', { withTimezone: true }),
    // Date personale: doar acestea (fără CNP, fără motiv sensibil).
    name: text('name'),
    email: text('email'),
    phone: text('phone'),
    note: text('note'),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    // Cetățeanul a venit la ghișeu (marcat de personal; starea rămâne „confirmată” până la final).
    checkedInAt: timestamp('checked_in_at', { withTimezone: true }),
    // Motivul anulării sau respingerii de către personal (îl vede cetățeanul).
    staffMessage: text('staff_message'),
    // Reamintirile trimise (fiecare o singură dată).
    reminder24SentAt: timestamp('reminder24_sent_at', { withTimezone: true }),
    reminder2SentAt: timestamp('reminder2_sent_at', { withTimezone: true }),
    // Datele personale au fost șterse (după perioada aleasă de primărie sau la cerere).
    personalDataRemovedAt: timestamp('personal_data_removed_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index('appointments_institution_starts_idx').on(t.institutionId, t.startsAt),
    index('appointments_email_idx')
      .on(t.institutionId, sql`lower(${t.email})`)
      .where(sql`${t.email} IS NOT NULL`),
    unique('appointments_institution_code_key').on(t.institutionId, t.code),
    unique('appointments_institution_id_id_key').on(t.institutionId, t.id),
    foreignKey({
      name: 'appointments_service_fk',
      columns: [t.institutionId, t.serviceId],
      foreignColumns: [appointmentServices.institutionId, appointmentServices.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'appointments_desk_fk',
      columns: [t.institutionId, t.deskId],
      foreignColumns: [appointmentDesks.institutionId, appointmentDesks.id],
    }).onDelete('restrict'),
    check('appointments_range', sql`${t.startsAt} < ${t.endsAt}`),
    check(
      'appointments_lengths',
      sql`(${t.name} IS NULL OR char_length(${t.name}) <= 120) AND (${t.email} IS NULL OR char_length(${t.email}) <= 254) AND (${t.phone} IS NULL OR char_length(${t.phone}) <= 30) AND (${t.note} IS NULL OR char_length(${t.note}) <= 500)`,
    ),
  ],
);

/**
 * Lista de așteptare: cetățeanul cere să fie anunțat dacă se eliberează o oră mai devreme decât
 * prima oră liberă din momentul înscrierii. Confirmată din email; anunțat o singură dată, apoi
 * rândul se șterge (la fel la expirare, renunțare sau ștergerea datelor).
 */
export const appointmentWaitlist = pgTable(
  'appointment_waitlist',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id, { onDelete: 'restrict' }),
    serviceId: uuid('service_id').notNull(),
    email: text('email').notNull(),
    // Prima oră liberă la înscriere (null = nicio oră liberă atunci).
    firstFreeAt: timestamp('first_free_at', { withTimezone: true }),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('appointment_waitlist_email_key').on(
      t.institutionId,
      t.serviceId,
      sql`lower(${t.email})`,
    ),
    foreignKey({
      name: 'appointment_waitlist_service_fk',
      columns: [t.institutionId, t.serviceId],
      foreignColumns: [appointmentServices.institutionId, appointmentServices.id],
    }).onDelete('cascade'),
    check('appointment_waitlist_email_length', sql`char_length(${t.email}) <= 254`),
  ],
);

// ---------- Harta orașului ----------

/** Ce pune primăria pe hartă: avarie, anunț, lucrare, investiție, eveniment, obiectiv. */
export const MAP_ITEM_KINDS = [
  'outage',
  'announcement',
  'works',
  'investment',
  'event',
  'place',
] as const;
export const mapItemKind = pgEnum('map_item_kind', MAP_ITEM_KINDS);
/** Stadiul: în plan (anunțat dinainte), în desfășurare, încheiat. */
export const MAP_ITEM_STATUSES = ['planned', 'active', 'done'] as const;
export const mapItemStatus = pgEnum('map_item_status', MAP_ITEM_STATUSES);
/** Ce e afectat la o avarie (pentru filtre și abonări). */
export const OUTAGE_UTILITIES = [
  'water',
  'sewer',
  'power',
  'gas',
  'heating',
  'road',
  'other',
] as const;

/**
 * Punctele primăriei de pe harta orașului. Un punct (cu o zonă opțională, ca cerc) și o perioadă.
 * Fără date personale: doar ce publică primăria. Nu se șterg, se încheie (sau se ascund).
 */
export const mapItems = pgTable(
  'map_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id, { onDelete: 'restrict' }),
    kind: mapItemKind('kind').notNull(),
    // Doar la avarii: apă, canal, curent, gaz, căldură, drum, altele.
    utility: text('utility'),
    title: text('title').notNull(),
    description: text('description'),
    // Adresa scrisă (ex. „Str. Mihai Viteazu, între nr. 2 și 20”).
    address: text('address'),
    location: geometry('location', { type: 'point', mode: 'xy', srid: 4326 }).notNull(),
    // Zona afectată (cerc în jurul punctului), în metri; lipsă = doar punctul.
    radiusMeters: integer('radius_meters'),
    status: mapItemStatus('status').notNull().default('active'),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull().defaultNow(),
    // Sfârșitul estimat (lucrări, avarii) sau al evenimentului; lipsă = necunoscut.
    endsAt: timestamp('ends_at', { withTimezone: true }),
    // Ascuns de pe harta publică (ex. ciornă); personalul îl vede oricum.
    isPublic: boolean('is_public').notNull().default(true),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (t) => [
    index('map_items_institution_status_idx').on(t.institutionId, t.status),
    index('map_items_location_idx').using('gist', t.location),
    unique('map_items_institution_id_id_key').on(t.institutionId, t.id),
    check('map_items_title_length', sql`char_length(${t.title}) BETWEEN 3 AND 120`),
    check(
      'map_items_text_lengths',
      sql`(${t.description} IS NULL OR char_length(${t.description}) <= 2000) AND (${t.address} IS NULL OR char_length(${t.address}) <= 200)`,
    ),
    check(
      'map_items_radius',
      sql`${t.radiusMeters} IS NULL OR ${t.radiusMeters} BETWEEN 10 AND 5000`,
    ),
    check('map_items_period', sql`${t.endsAt} IS NULL OR ${t.endsAt} > ${t.startsAt}`),
    check(
      'map_items_utility',
      sql`(${t.kind} = 'outage') = (${t.utility} IS NOT NULL) AND (${t.utility} IS NULL OR ${t.utility} IN ('water','sewer','power','gas','heating','road','other'))`,
    ),
  ],
);

/**
 * „Anunță-mă” pe harta orașului: cetățeanul alege un loc, o rază și tipurile care îl interesează;
 * primește un email când apare ceva acolo și când se încheie. Doar emailul (confirmat din email);
 * expiră după un an; se șterge la renunțare sau la cerere.
 */
export const citySubscriptions = pgTable(
  'city_subscriptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id, { onDelete: 'restrict' }),
    email: text('email').notNull(),
    location: geometry('location', { type: 'point', mode: 'xy', srid: 4326 }).notNull(),
    radiusMeters: integer('radius_meters').notNull(),
    kinds: text('kinds').array().notNull(),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('city_subscriptions_institution_idx').on(t.institutionId),
    index('city_subscriptions_email_idx').on(t.institutionId, sql`lower(${t.email})`),
    check('city_subscriptions_email_length', sql`char_length(${t.email}) <= 254`),
    check('city_subscriptions_radius', sql`${t.radiusMeters} BETWEEN 100 AND 10000`),
    check(
      'city_subscriptions_kinds',
      sql`cardinality(${t.kinds}) BETWEEN 1 AND 6 AND ${t.kinds} <@ ARRAY['outage','announcement','works','investment','event','place']::text[]`,
    ),
  ],
);

/** Numerotarea programărilor: un contor pe instituție și an (P-2026-000001, …). */
export const appointmentCounters = pgTable(
  'appointment_counters',
  {
    institutionId: uuid('institution_id')
      .notNull()
      .references(() => institutions.id, { onDelete: 'restrict' }),
    year: integer('year').notNull(),
    lastNumber: integer('last_number').notNull(),
  },
  (t) => [primaryKey({ columns: [t.institutionId, t.year] })],
);
