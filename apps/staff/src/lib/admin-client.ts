'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { apiFetch } from './reauth';

const KNOWN = [
  'email_taken',
  'cannot_change_self',
  'last_admin',
  'last_category',
  'already_active',
  'email_locked',
  'invalid_department',
  'low_contrast',
  'invalid_logo',
  'slug_taken',
  'registry_backwards',
  'not_ready',
  'already_launched',
  'role_disabled',
  'reauth_required',
  'overlapping_hours',
  'invalid_desk',
  'slot_taken',
  'invalid_transition',
  'appointment_not_found',
  'desk_not_found',
  'service_not_found',
];

/**
 * Trimite o modificare la API (/api/...) și reîncarcă datele paginii.
 * Întoarce un mesaj de eroare deja tradus, sau null.
 */
export function useAdminAction() {
  const router = useRouter();
  const t = useTranslations('settings');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(
    path: string,
    method: 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    body?: unknown,
    /** Primește răspunsul API-ului (ex. numărul programării făcute). */
    onData?: (data: unknown) => void,
  ): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch(`/api${path}`, {
        method,
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (res.ok) {
        if (onData) onData(await res.json().catch(() => null));
        router.refresh();
        return true;
      }
      const payload = (await res.json().catch(() => ({}))) as { code?: string };
      setError(
        payload.code && KNOWN.includes(payload.code)
          ? t(`errors.${payload.code}`)
          : res.status === 400
            ? t('errors.validation')
            : t('errors.unknown'),
      );
    } catch {
      setError(t('errors.unknown'));
    } finally {
      setBusy(false);
    }
    return false;
  }

  return { run, busy, error, setError };
}
