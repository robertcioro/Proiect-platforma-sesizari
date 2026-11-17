import { getTranslations } from 'next-intl/server';
import { getMe, getPasskeys } from '../../../lib/api.server';
import { ChangePasswordForm } from './ChangePasswordForm';
import { PasskeysCard } from './PasskeysCard';
import { RecoveryCodesCard } from './RecoveryCodesCard';
import { ChangeEmailCard, ProfileCard } from './ProfileCard';

/** Contul meu: datele contului (nume, telefon, email), cheile de securitate, codurile de recuperare și parola. */
export default async function AccountPage() {
  const me = await getMe();
  const t = await getTranslations('account');
  const tr = await getTranslations('roles');
  if (!me) return null;
  // În modul suport, contul de suport nu are 2FA propriu (deci nici chei) și nu se modifică.
  const keys = me.support ? null : await getPasskeys();
  return (
    <div className="stack account">
      <h1>{t('title')}</h1>
      <ProfileCard
        name={me.name}
        email={me.email}
        phone={me.phone}
        role={tr(me.role)}
        institution={me.institution.name}
        editable={!me.support}
      />
      {!me.support && <ChangeEmailCard pendingEmail={me.pendingEmail} />}
      {keys?.ok && <PasskeysCard keys={keys.data} required={me.security.passkeyRequired} />}
      {!me.support && (
        <RecoveryCodesCard
          email={me.email}
          // Proprietarul platformei cu cheie intră doar cu cheia (codurile nu o înlocuiesc).
          passkeyOnly={me.role === 'super_admin' && me.security.passkeys > 0}
        />
      )}
      {me.support ? <p className="muted">{t('supportNoPassword')}</p> : <ChangePasswordForm />}
    </div>
  );
}
