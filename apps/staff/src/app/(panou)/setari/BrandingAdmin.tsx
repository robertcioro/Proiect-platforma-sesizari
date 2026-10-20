'use client';

import { checkBrandColor, darken, HEX_COLOR, MIN_CONTRAST } from '@sesizo/shared';
import { Alert, Button, Card } from '@sesizo/ui';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useId, useState, type CSSProperties, type FormEvent } from 'react';
import { useAdminAction } from '../../../lib/admin-client';
import { ConfirmButton } from './ConfirmButton';

const nf = new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 1 });

/** Culoarea principală a instituției: alegere, verificarea contrastului pe loc, previzualizare. */
export function ColorAdmin({
  actionColor,
  defaultColor,
}: {
  actionColor: string | null;
  defaultColor: string;
}) {
  const t = useTranslations('branding');
  const id = useId();
  const { run, busy, error } = useAdminAction();
  const [value, setValue] = useState(actionColor ?? defaultColor);
  const [saved, setSaved] = useState(false);

  const valid = HEX_COLOR.test(value);
  const check = valid ? checkBrandColor(value) : null;
  const changed = value.toLowerCase() !== (actionColor ?? defaultColor).toLowerCase();
  // Previzualizarea folosește aceleași variabile CSS ca restul aplicației.
  const preview = (
    check?.ok
      ? {
          '--color-action': value,
          '--color-action-hover': darken(value),
          '--color-focus': value,
        }
      : {}
  ) as CSSProperties;

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaved(false);
    if (!check?.ok) return;
    if (await run('/admin/branding/color', 'PUT', { actionColor: value })) setSaved(true);
  }

  async function reset() {
    setSaved(false);
    if (await run('/admin/branding/color', 'PUT', { actionColor: null })) {
      setValue(defaultColor);
      setSaved(true);
    }
  }

  return (
    <Card className="stack">
      <h2 className="admin-form__title">{t('colorTitle')}</h2>
      <p className="muted">{t('colorIntro')}</p>
      {error && <Alert tone="error">{error}</Alert>}
      {saved && !error && <Alert>{t('saved')}</Alert>}
      <form method="post" className="stack" onSubmit={save}>
        <div className="color-row">
          <div className="ui-field">
            <label htmlFor={`${id}-picker`} className="ui-field__label">
              {t('pick')}
            </label>
            <input
              id={`${id}-picker`}
              type="color"
              value={valid ? value : defaultColor}
              onChange={(e) => setValue(e.target.value)}
              className="color-picker"
            />
          </div>
          <div className="ui-field">
            <label htmlFor={`${id}-hex`} className="ui-field__label">
              {t('hex')}
            </label>
            <input
              id={`${id}-hex`}
              type="text"
              value={value}
              onChange={(e) => setValue(e.target.value.trim())}
              maxLength={7}
              spellCheck={false}
              autoComplete="off"
              aria-describedby={`${id}-check`}
              aria-invalid={!check?.ok}
              className="ui-field__input mono color-hex"
            />
          </div>
        </div>

        <p id={`${id}-check`} role="status" className={check?.ok ? 'contrast-ok' : 'due--overdue'}>
          {!valid
            ? t('invalid')
            : check!.ok
              ? t('contrastOk', { ratio: nf.format(check!.contrast) })
              : t('contrastLow', {
                  ratio: nf.format(check!.contrast),
                  min: nf.format(MIN_CONTRAST),
                })}
        </p>

        <div className="brand-preview" style={preview} aria-label={t('previewLabel')} role="group">
          <p className="muted">{t('preview')}</p>
          <span className="ui-button ui-button--primary" aria-hidden="true">
            {t('sampleButton')}
          </span>
          <span className="brand-preview__link" aria-hidden="true">
            {t('sampleLink')}
          </span>
        </div>

        <div className="admin-form__actions">
          <Button type="submit" disabled={busy || !check?.ok || !changed}>
            {busy ? t('saving') : t('save')}
          </Button>
          {actionColor && (
            <ConfirmButton variant="secondary" disabled={busy} onConfirm={() => void reset()}>
              {t('reset')}
            </ConfirmButton>
          )}
        </div>
      </form>
    </Card>
  );
}

/** Stema instituției: încărcare (PNG, JPEG, WebP, max. 1 MB), previzualizare, ștergere. */
export function LogoAdmin({
  slug,
  institutionName,
  logo,
}: {
  slug: string;
  institutionName: string;
  logo: { version: number; width: number; height: number } | null;
}) {
  const t = useTranslations('branding');
  const ts = useTranslations('settings');
  const id = useId();
  const router = useRouter();
  const { run, busy: deleting, error: deleteError } = useAdminAction();
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function upload(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setSaved(false);
    const file = new FormData(e.currentTarget).get('logo');
    if (!(file instanceof File) || file.size === 0) {
      setError(t('logoChoose'));
      return;
    }
    if (file.size > 1024 * 1024) {
      setError(ts('errors.invalid_logo'));
      return;
    }
    setUploading(true);
    try {
      const body = new FormData();
      body.set('logo', file);
      const res = await fetch('/api/admin/branding/logo', {
        method: 'PUT',
        credentials: 'same-origin',
        body,
      });
      if (res.ok) {
        setSaved(true);
        (e.target as HTMLFormElement).reset();
        router.refresh();
      } else {
        setError(
          res.status === 400 || res.status === 413
            ? ts('errors.invalid_logo')
            : ts('errors.unknown'),
        );
      }
    } catch {
      setError(ts('errors.unknown'));
    } finally {
      setUploading(false);
    }
  }

  async function remove() {
    setSaved(false);
    await run('/admin/branding/logo', 'DELETE');
  }

  const busy = uploading || deleting;
  return (
    <Card className="stack">
      <h2 className="admin-form__title">{t('logoTitle')}</h2>
      <p className="muted">{t('logoIntro')}</p>
      {(error ?? deleteError) && <Alert tone="error">{error ?? deleteError}</Alert>}
      {saved && <Alert>{t('logoSaved')}</Alert>}
      {logo ? (
        <img
          src={`/api/public/institutions/${slug}/logo?v=${logo.version}`}
          alt={t('logoAlt', { name: institutionName })}
          width={logo.width}
          height={logo.height}
          className="logo-preview"
        />
      ) : (
        <p className="muted">{t('noLogo')}</p>
      )}
      <form method="post" className="stack" onSubmit={upload}>
        <div className="ui-field">
          <label htmlFor={`${id}-file`} className="ui-field__label">
            {logo ? t('logoReplace') : t('logoUpload')}
          </label>
          <p id={`${id}-hint`} className="ui-field__hint">
            {t('logoHint')}
          </p>
          <input
            id={`${id}-file`}
            name="logo"
            type="file"
            accept="image/png,image/jpeg,image/webp"
            aria-describedby={`${id}-hint`}
            className="ui-field__input"
          />
        </div>
        <div className="admin-form__actions">
          <Button type="submit" disabled={busy}>
            {uploading ? t('saving') : t('logoSave')}
          </Button>
          {logo && (
            <ConfirmButton variant="secondary" disabled={busy} onConfirm={() => void remove()}>
              {t('logoRemove')}
            </ConfirmButton>
          )}
        </div>
      </form>
    </Card>
  );
}
