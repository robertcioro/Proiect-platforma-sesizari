import { getTranslations } from 'next-intl/server';

export default async function PlatformPage() {
  const t = await getTranslations('platform');
  return (
    <>
      <h1>{t('title')}</h1>
      <p className="muted">{t('intro')}</p>
    </>
  );
}
