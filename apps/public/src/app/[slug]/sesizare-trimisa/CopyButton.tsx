'use client';

import { useState } from 'react';

export function CopyButton({
  text,
  label,
  doneLabel,
}: {
  text: string;
  label: string;
  doneLabel: string;
}) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="ui-button ui-button--secondary"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 2500);
        } catch {
          // Copierea poate fi blocată de browser; numărul rămâne vizibil pe ecran.
        }
      }}
    >
      {/* Confirmarea „Copiat” e anunțată și de cititoarele de ecran. */}
      <span aria-live="polite">{done ? doneLabel : label}</span>
    </button>
  );
}
