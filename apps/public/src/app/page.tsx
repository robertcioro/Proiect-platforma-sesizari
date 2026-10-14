import { Button, Card } from '@sesizo/ui';
import { getTranslations } from 'next-intl/server';
import { productName } from '../lib/config';

export default async function HomePage() {
  const t = await getTranslations('home');
  return (
    <main id="continut" className="page stack">
      <p className="product">{await productName()}</p>
      <h1>{t('heading')}</h1>
      <p className="lead">{t('intro')}</p>

      <Card className="stack">
        <h2>{t('stepsHeading')}</h2>
        <ol className="steps">
          <li>{t('step1')}</li>
          <li>{t('step2')}</li>
          <li>{t('step3')}</li>
        </ol>
      </Card>

      {/* Formularul vine în Pasul 1. Butonul e vizibil, dar marcat clar ca indisponibil. */}
      <Button size="large" block aria-disabled="true" aria-describedby="in-curand">
        {t('report')}
      </Button>
      <p id="in-curand" className="muted">
        {t('comingSoon')}
      </p>
      <p className="muted">
        {t('noAccount')} {t('privacy')}
      </p>
    </main>
  );
}
