'use client';

import { Button } from '@sesizo/ui';
import { useId, useState } from 'react';

/** Un text gata de copiat (adresă sau cod pentru site), cu butonul „Copiază”. */
export function CopyField({
  label,
  value,
  copyLabel,
  copiedLabel,
  multiline = false,
}: {
  label: string;
  value: string;
  copyLabel: string;
  copiedLabel: string;
  multiline?: boolean;
}) {
  const id = useId();
  const [copied, setCopied] = useState(false);
  return (
    <div className="copy-field">
      <label htmlFor={id} className="ui-field__label">
        {label}
      </label>
      {multiline ? (
        <textarea
          id={id}
          className="ui-field__input copy-field__code"
          value={value}
          readOnly
          rows={4}
        />
      ) : (
        <input id={id} className="ui-field__input" value={value} readOnly />
      )}
      <div className="copy-field__actions">
        <Button
          variant="secondary"
          onClick={async () => {
            await navigator.clipboard.writeText(value);
            setCopied(true);
            setTimeout(() => setCopied(false), 2500);
          }}
        >
          {copyLabel}
        </Button>
        <span role="status" className="muted small">
          {copied ? copiedLabel : ''}
        </span>
      </div>
    </div>
  );
}
