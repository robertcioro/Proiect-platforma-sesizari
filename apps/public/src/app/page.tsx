import { getTranslations } from 'next-intl/server';
import { getInstitutions } from '../lib/api.server';
import { ProductLogo } from '@sesizo/ui';
import { productBrand, productName } from '../lib/config';
import { InstitutionPicker } from './InstitutionPicker';

export default async function HomePage() {
  const t = await getTranslations('picker');
  const institutions = await getInstitutions();
  return (
    <main id="continut" className="page stack">
      <p className="product">
        <ProductLogo name={await productName()} hasLogo={Boolean(await productBrand())} />
      </p>
      <h1>{t('heading')}</h1>
      <p className="lead">{t('intro')}</p>
      <InstitutionPicker institutions={institutions} />
      <p className="muted">{t('noAccount')}</p>
    </main>
  );
}
