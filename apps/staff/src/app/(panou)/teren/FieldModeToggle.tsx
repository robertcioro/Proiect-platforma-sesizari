'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

const KEY = 'sesizo.fieldMode';

/**
 * „Mod teren”: butoane foarte mari (merg și cu mănuși) și contrast puternic, ca ecranul să se
 * vadă în soare. Alegerea rămâne pe acest telefon.
 */
export function FieldModeToggle() {
  const t = useTranslations('field');
  const [on, setOn] = useState(false);

  useEffect(() => {
    let saved = false;
    try {
      saved = window.localStorage.getItem(KEY) === '1';
    } catch {
      // Fără localStorage (navigare privată): modul obișnuit.
    }
    setOn(saved);
  }, []);

  useEffect(() => {
    document.documentElement.toggleAttribute('data-field-mode', on);
  }, [on]);

  function toggle() {
    const next = !on;
    setOn(next);
    try {
      window.localStorage.setItem(KEY, next ? '1' : '0');
    } catch {
      // Se aplică doar până la reîncărcarea paginii.
    }
  }

  return (
    <button type="button" className="field-mode-toggle" aria-pressed={on} onClick={toggle}>
      <svg
        aria-hidden="true"
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
      >
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
      </svg>
      {t('fieldMode')}
    </button>
  );
}
