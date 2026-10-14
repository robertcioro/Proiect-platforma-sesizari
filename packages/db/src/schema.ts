import { STAFF_ROLES } from '@sesizo/shared';
import { sql } from 'drizzle-orm';
import {
  bigserial,
  boolean,
  check,
  foreignKey,
  index,
  inet,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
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
  // Identificator scurt, folosit în adrese (ex. subdomeniu).
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  settings: jsonb('settings').notNull().default({}),
  branding: jsonb('branding').notNull().default({}),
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
  ],
);

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    // NULL doar pentru super_admin (nivel de platformă).
    institutionId: uuid('institution_id').references(() => institutions.id, {
      onDelete: 'restrict',
    }),
    role: staffRole('role').notNull(),
    name: text('name').notNull(),
    email: text('email').notNull(),
    phone: text('phone'),
    isActive: boolean('is_active').notNull().default(true),
    ...timestamps,
  },
  (t) => [
    index('users_institution_idx').on(t.institutionId),
    // Un email apare o singură dată (fără diferențe de litere mari/mici).
    uniqueIndex('users_email_lower_key').on(sql`lower(${t.email})`),
    check(
      'users_institution_matches_role',
      sql`(${t.role} = 'super_admin') = (${t.institutionId} IS NULL)`,
    ),
  ],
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
  },
  (t) => [index('audit_log_institution_created_idx').on(t.institutionId, t.createdAt)],
);
