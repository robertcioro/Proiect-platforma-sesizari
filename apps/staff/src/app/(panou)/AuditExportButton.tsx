'use client';

import { Button } from '@sesizo/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { buildAuditCsv, type AuditExport } from '../../lib/audit-csv';
import { formatDateTime } from '../../lib/format';
import { apiFetch } from '../../lib/reauth';

/**
 * „Descarcă jurnalul” pentru un control: cere datele (cu reconfirmarea identității, dacă e
 * nevoie), face fișierul CSV în browser, cu textele în română, și îl descarcă.
 */
export function AuditExportButton({
  endpoint,
  filter = {},
  fileName,
  label,
  ariaLabel,
  variant = 'secondary',
}: {
  endpoint: string;
  filter?: { action?: string; from?: string; to?: string };
  fileName: string;
  label?: string;
  ariaLabel?: string;
  variant?: 'primary' | 'secondary';
}) {
  const t = useTranslations('audit');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);

  async function download() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch(`/api${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(filter),
      });
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as AuditExport;
      // În traduceri, punctul din numele acțiunii e scris „__” (ex. user__created).
      const actions = t.raw('actions') as Record<string, string>;
      const csv = buildAuditCsv(
        data,
        (key, values) => t(key, values),
        (code) => actions[code.replaceAll('.', '__')] ?? code,
        formatDateTime,
      );
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `${fileName}_${data.exportedAt.slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      setMessage({ error: false, text: t('exported', { count: data.rows.length }) });
    } catch {
      setMessage({ error: true, text: t('exportError') });
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="audit-export">
      <Button
        variant={variant}
        disabled={busy}
        onClick={() => void download()}
        aria-label={ariaLabel}
      >
        {busy ? t('exporting') : (label ?? t('export'))}
      </Button>
      <span role="status" className={message?.error ? 'due--overdue' : 'contrast-ok'}>
        {message?.text}
      </span>
    </span>
  );
}
