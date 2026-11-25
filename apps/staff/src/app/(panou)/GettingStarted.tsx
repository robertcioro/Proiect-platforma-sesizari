import { cookies } from 'next/headers';
import { getTranslations } from 'next-intl/server';
import { GuideBox } from './GuideBox';
import { GUIDE_COOKIE } from './guide-cookie';

type Role = 'admin' | 'operator' | 'field_worker';
const STEPS: Record<Role, string[]> = {
  admin: ['admin1', 'admin2', 'admin3', 'admin4'],
  operator: ['operator1', 'operator2', 'operator3', 'operator4'],
  field_worker: ['field1', 'field2', 'field3'],
};

/**
 * „Primii pași”: câteva rânduri despre ce face fiecare rol, până la „Am înțeles”.
 * Alegerea stă într-un cookie fără date personale (pe acest dispozitiv).
 */
export async function GettingStarted({ role }: { role: string }) {
  if (!(role in STEPS)) return null;
  if ((await cookies()).get(GUIDE_COOKIE)?.value === '1') return null;
  const t = await getTranslations('guide');
  return (
    <GuideBox title={t('title')} hideLabel={t('hide')}>
      <ol className="guide__steps">
        {STEPS[role as Role].map((k) => (
          <li key={k}>{t(k)}</li>
        ))}
      </ol>
    </GuideBox>
  );
}
