import { getTranslations } from 'next-intl/server';
import { getInstitutions } from '../lib/api.server';
import { ProductLogo } from '@sesizo/ui';
import { productBrand, productName } from '../lib/config';
import { InstitutionPicker } from './InstitutionPicker';

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  const { q } = await searchParams;
  const initialQuery = (typeof q === 'string' ? q : '').trim().slice(0, 80);
  const t = await getTranslations('picker');
  const institutions = await getInstitutions();
  return (
    <main id="continut" className="page stack">
      <p className="product">
        <ProductLogo name={await productName()} hasLogo={Boolean(await productBrand())} />
      </p>
      <svg className="home-art" aria-hidden="true" viewBox="0 0 350 150" fill="none">
        <rect className="home-art__road" x="0" y="104" width="350" height="46" />
        <path
          d="M0 127h350"
          stroke="#ffffff"
          strokeOpacity=".5"
          strokeWidth="3"
          strokeDasharray="18 14"
        />
        <rect className="home-art__block" x="18" y="48" width="44" height="56" rx="4" />
        <rect className="home-art__block" x="70" y="26" width="58" height="78" rx="4" />
        <rect className="home-art__block" x="236" y="38" width="50" height="66" rx="4" />
        <rect className="home-art__block" x="294" y="58" width="40" height="46" rx="4" />
        <g className="home-art__window">
          <rect x="80" y="38" width="10" height="10" rx="2" />
          <rect x="98" y="38" width="10" height="10" rx="2" />
          <rect x="80" y="58" width="10" height="10" rx="2" />
          <rect x="98" y="58" width="10" height="10" rx="2" />
          <rect x="246" y="50" width="10" height="10" rx="2" />
          <rect x="264" y="50" width="10" height="10" rx="2" />
        </g>
        <ellipse
          className="home-art__ripple"
          cx="175"
          cy="118"
          rx="16"
          ry="6"
          fill="#ffffff"
          fillOpacity=".5"
        />
        <g className="home-art__pin">
          <path d="M175 116s18-15.5 18-30a18 18 0 1 0-36 0c0 14.5 18 30 18 30z" fill="#ffffff" />
          <path
            d="M168 86l5 5 9-9"
            stroke="#e8641b"
            strokeWidth="4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      </svg>
      <h1>{t('heading')}</h1>
      <p className="lead">{t('intro')}</p>
      <InstitutionPicker institutions={institutions} initialQuery={initialQuery} />
      <p className="muted">{t('noAccount')}</p>
    </main>
  );
}
