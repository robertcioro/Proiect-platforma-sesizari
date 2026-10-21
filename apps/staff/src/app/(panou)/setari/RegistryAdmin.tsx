'use client';

import { Alert, Button, Card, TextField } from '@sesizo/ui';
import { useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';
import type { AdminRegistry } from '../../../lib/api.server';
import { useAdminAction } from '../../../lib/admin-client';

/** Registrul de intrare: următorul număr de înregistrare, care poate fi doar mutat înainte. */
export function RegistryAdmin({ registry }: { registry: AdminRegistry }) {
  const t = useTranslations('registryAdmin');
  const ts = useTranslations('settings');
  const { run, busy, error } = useAdminAction();
  const [saved, setSaved] = useState<number | null>(null);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSaved(null);
    const nextNumber = Number(new FormData(e.currentTarget).get('nextNumber'));
    if (await run('/admin/registry', 'PUT', { nextNumber })) setSaved(nextNumber);
  }

  return (
    <Card className="stack">
      <h2 className="admin-form__title">{t('title')}</h2>
      <p className="muted">{t('intro')}</p>
      <p>
        <strong>{t('year', { year: registry.year })}</strong> · {t('next')}{' '}
        <strong>{registry.nextNumber}</strong>.
      </p>
      {error && <Alert tone="error">{error}</Alert>}
      {saved !== null && <Alert>{t('saved', { number: saved })}</Alert>}
      <form method="post" className="admin-form" onSubmit={submit}>
        <TextField
          key={registry.nextNumber}
          label={t('nextLabel')}
          hint={t('nextHint')}
          name="nextNumber"
          type="number"
          inputMode="numeric"
          min={registry.nextNumber}
          max={9999999}
          step={1}
          required
          defaultValue={registry.nextNumber}
        />
        <div className="admin-form__actions">
          <Button type="submit" disabled={busy}>
            {busy ? ts('saving') : ts('save')}
          </Button>
        </div>
      </form>
    </Card>
  );
}
