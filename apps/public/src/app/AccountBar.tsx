import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { getCitizenHistory, getCitizenMe } from '../lib/citizen.server';
import { NewsBanner } from './NewsBanner';

/** Sus, pe fiecare pagină: „Intră în cont” sau „Contul meu” (contul e opțional), plus vești. */
export async function AccountBar() {
  const t = await getTranslations('account.nav');
  // O problemă la citirea contului nu oprește pagina: arătăm „Intră în cont”.
  const me = await getCitizenMe().catch(() => null);
  // Vești: sesizările proprii rezolvate, care așteaptă părerea omului.
  const news = me
    ? ((await getCitizenHistory().catch(() => null)) ?? [])
        .filter((r) => r.role === 'reporter' && r.status === 'resolved')
        .map((r) => ({
          key: `${r.institution.slug}/${r.code}`,
          title: r.title ?? r.category,
          href: `/${r.institution.slug}/urmarire/${r.trackingToken}`,
        }))
    : [];
  return (
    <>
      {news.length > 0 && <NewsBanner items={news} />}
      <nav className="account-bar" aria-label={me ? t('mine') : t('login')}>
        <Link href={me ? '/cont' : '/cont/intra'}>{me ? t('mine') : t('login')}</Link>
      </nav>
    </>
  );
}
