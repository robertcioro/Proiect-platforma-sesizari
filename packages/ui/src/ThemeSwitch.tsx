'use client';

import { useState } from 'react';
import { THEME_COOKIE, themeAttribute, type ThemeChoice } from './theme';
import { cx } from './cx';

export interface ThemeSwitchProps {
  initial: ThemeChoice;
  /** Textele vin din fișierul de traduceri al aplicației. */
  labels: { legend: string; auto: string; light: string; dark: string };
  className?: string;
}

const CHOICES: ThemeChoice[] = ['auto', 'light', 'dark'];

/** „Aspect”: Automat (ca dispozitivul), Luminos sau Întunecat. Se schimbă imediat. */
export function ThemeSwitch({ initial, labels, className }: ThemeSwitchProps) {
  const [choice, setChoice] = useState<ThemeChoice>(initial);

  function choose(next: ThemeChoice) {
    setChoice(next);
    const attr = themeAttribute(next);
    if (attr) document.documentElement.dataset.theme = attr;
    else delete document.documentElement.dataset.theme;
    // Un an; fără date personale. Automat = cookie șters.
    document.cookie =
      next === 'auto'
        ? `${THEME_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`
        : `${THEME_COOKIE}=${next}; Path=/; Max-Age=31536000; SameSite=Lax`;
  }

  return (
    <fieldset className={cx('ui-theme-switch', className)}>
      <legend className="ui-theme-switch__legend">{labels.legend}</legend>
      <div className="ui-theme-switch__options">
        {CHOICES.map((c) => (
          <label key={c} className="ui-theme-switch__option">
            <input
              type="radio"
              name="aspect"
              value={c}
              checked={choice === c}
              onChange={() => choose(c)}
            />
            <span>{labels[c]}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
