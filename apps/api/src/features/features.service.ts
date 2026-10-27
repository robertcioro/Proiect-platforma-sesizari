import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { schema, withTenant, type Db, type Tx } from '@sesizo/db';
import { resolveFeatures, type FeatureKey, type Features, type StaffRole } from '@sesizo/shared';
import { eq } from 'drizzle-orm';
import { DB } from '../tokens.js';

export const FEATURE_DISABLED = {
  code: 'feature_disabled',
  message: 'Această funcție nu este disponibilă.',
};

/** Funcțiile pornite ale unei instituții (setate de proprietarul platformei). */
@Injectable()
export class FeaturesService {
  constructor(@Inject(DB) private readonly db: Db) {}

  get(institutionId: string): Promise<Features> {
    return withTenant(this.db, institutionId, (tx) => readFeatures(tx, institutionId));
  }

  /** Funcția e oprită → 404 (pentru instituție, funcția „nu există”). */
  async require(institutionId: string, key: FeatureKey): Promise<void> {
    if (!(await this.get(institutionId))[key]) throw new NotFoundException(FEATURE_DISABLED);
  }
}

/** Citirea în tranzacția curentă (contextul instituției trebuie să fie deja setat). */
export async function readFeatures(tx: Tx, institutionId: string): Promise<Features> {
  const [row] = await tx
    .select({ features: schema.institutions.features })
    .from(schema.institutions)
    .where(eq(schema.institutions.id, institutionId));
  return resolveFeatures(row?.features);
}

/** Un rol care depinde de o funcție oprită nu mai poate intra (contul rămâne, neatins). */
export function roleAllowed(role: StaffRole, features: Features): boolean {
  if (role === 'field_worker') return features.fieldTeam;
  return true;
}

/** La crearea unui cont sau la schimbarea rolului: rolul trebuie să fie disponibil. */
export async function requireRoleEnabled(tx: Tx, institutionId: string, role: StaffRole) {
  if (!roleAllowed(role, await readFeatures(tx, institutionId))) {
    throw new BadRequestException({ code: 'role_disabled', message: 'Rolul nu este disponibil.' });
  }
}
