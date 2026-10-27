import { Card } from '@sesizo/ui';
import { getTranslations } from 'next-intl/server';
import { getMe, getPasskeys } from '../../../lib/api.server';
import { ChangePasswordForm } from './ChangePasswordForm';
import { PasskeysCard } from './PasskeysCard';

/** Contul meu: datele contului, cheile de securitate și schimbarea parolei. */
export default async function AccountPage() {
  const me = await getMe();
  const t = await getTranslations('account');
  const tr = await getTranslations('roles');
  if (!me) return null;
  // În modul suport, contul de suport nu are 2FA propriu (deci nici chei).
  const keys = me.support ? null : await getPasskeys();
  return (
    <div className="stack account">
      <h1>{t('title')}</h1>
      <Card className="stack">
        <dl className="detail__facts">
          <dt>{t('name')}</dt>
          <dd>{me.name}</dd>
          <dt>{t('email')}</dt>
          <dd>{me.email}</dd>
          <dt>{t('role')}</dt>
          <dd>{tr(me.role)}</dd>
          <dt>{t('institution')}</dt>
          <dd>{me.institution.name}</dd>
        </dl>
      </Card>
      {keys?.ok && <PasskeysCard keys={keys.data} required={me.security.passkeyRequired} />}
      {me.support ? <p className="muted">{t('supportNoPassword')}</p> : <ChangePasswordForm />}
    </div>
  );
}
