import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { getCitizenMe } from '../lib/citizen.server';

/** Sus, pe fiecare pagină: „Intră în cont” sau „Contul meu” (contul e opțional). */
export async function AccountBar() {
  const t = await getTranslations('account.nav');
  // O problemă la citirea contului nu oprește pagina: arătăm „Intră în cont”.
  const me = await getCitizenMe().catch(() => null);
  return (
    <nav className="account-bar" aria-label={me ? t('mine') : t('login')}>
      <Link href={me ? '/cont' : '/cont/intra'}>{me ? t('mine') : t('login')}</Link>
    </nav>
  );
}
