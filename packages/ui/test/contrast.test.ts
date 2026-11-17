// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Verifică automat contrastul culorilor din tokens.css (WCAG 1.4.3: minimum 4.5:1 pentru text).
const css = readFileSync(new URL('../src/tokens.css', import.meta.url), 'utf8');
const [lightCss, darkCss = ''] = css.split('@media (prefers-color-scheme: dark)');
const parse = (block: string) =>
  Object.fromEntries(
    [...block.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})/g)].map((m) => [m[1]!, m[2]!]),
  );
const tokens = parse(lightCss!);
// Modul întunecat apare de două ori: după dispozitiv (@media) și ales de persoană (data-theme).
const [autoDark = '', chosenDark = ''] = darkCss.split(":root[data-theme='dark']");
// Modul întunecat: aceleași perechi, cu valorile de noapte (culoarea principală rămâne aceeași).
const dark = { ...tokens, ...parse(darkCss) };

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

const PAIRS: Array<[text: string, background: string]> = [
  ['color-text', 'color-bg'],
  ['color-text', 'color-card'],
  ['color-text-secondary', 'color-card'],
  ['color-text-secondary', 'color-bg'],
  ['color-on-action', 'color-action'],
  ['color-on-action', 'color-action-hover'],
  ['color-action', 'color-card'],
  ['color-danger-text', 'color-danger-bg'],
  ['color-danger-text', 'color-card'],
  ['status-new-text', 'status-new-bg'],
  ['status-validated-text', 'status-validated-bg'],
  ['status-assigned-text', 'status-assigned-bg'],
  ['status-in-progress-text', 'status-in-progress-bg'],
  ['status-resolved-text', 'status-resolved-bg'],
  ['status-rejected-text', 'status-rejected-bg'],
  ['status-overdue-text', 'status-overdue-bg'],
  ['color-text-secondary', 'color-surface-muted'],
  ['color-text-secondary', 'color-field-bg'],
  ['color-action', 'color-bg'],
  ['cat-1-fg', 'cat-1-bg'],
  ['cat-2-fg', 'cat-2-bg'],
  ['cat-3-fg', 'cat-3-bg'],
  ['cat-4-fg', 'cat-4-bg'],
  ['cat-5-fg', 'cat-5-bg'],
  ['cat-6-fg', 'cat-6-bg'],
];

/** Amestecul din CSS: color-mix(in srgb, A p%, B), canal cu canal. */
function mix(a: string, b: string, p: number): string {
  const ch = (h: string, i: number) => parseInt(h.slice(i, i + 2), 16);
  return (
    '#' +
    [1, 3, 5]
      .map((i) =>
        Math.round(ch(a, i) * p + ch(b, i) * (1 - p))
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}

describe('contrast culori, modul întunecat (WCAG AA)', () => {
  // În modul întunecat, linkurile folosesc o nuanță deschisă a culorii principale.
  const actionText = mix(tokens['color-action']!, '#ffffff', 0.35);
  const darkPairs = PAIRS.filter(([t]) => t !== 'color-action').map(([t, b]) => [t, b] as const);

  it.each(darkPairs)('%s pe %s are contrast ≥ 4.5:1', (text, bg) => {
    expect(dark[text], `lipsește --${text}`).toBeDefined();
    expect(contrast(dark[text]!, dark[bg]!)).toBeGreaterThanOrEqual(4.5);
  });

  it('linkurile (nuanța deschisă a culorii principale) pe fundal și pe card', () => {
    expect(contrast(actionText, dark['color-bg']!)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(actionText, dark['color-card']!)).toBeGreaterThanOrEqual(4.5);
  });

  it('marginea câmpurilor: ≥ 3:1 față de fundalul lor și față de card', () => {
    expect(contrast(dark['color-field-border']!, dark['color-field-bg']!)).toBeGreaterThanOrEqual(
      3,
    );
    expect(contrast(dark['color-field-border']!, dark['color-card']!)).toBeGreaterThanOrEqual(3);
  });
});

describe('contrast culori (WCAG AA)', () => {
  it.each(PAIRS)('%s pe %s are contrast ≥ 4.5:1', (text, bg) => {
    expect(tokens[text], `lipsește --${text}`).toBeDefined();
    expect(tokens[bg], `lipsește --${bg}`).toBeDefined();
    expect(contrast(tokens[text]!, tokens[bg]!)).toBeGreaterThanOrEqual(4.5);
  });

  it('marginea câmpurilor de formular: ≥ 3:1 față de fundalul lor și față de card (WCAG 1.4.11)', () => {
    expect(
      contrast(tokens['color-field-border']!, tokens['color-field-bg']!),
    ).toBeGreaterThanOrEqual(3);
    expect(contrast(tokens['color-field-border']!, tokens['color-card']!)).toBeGreaterThanOrEqual(
      3,
    );
  });
});

describe('aspectul ales de persoană', () => {
  it('„Întunecat” ales are exact aceleași culori ca modul întunecat după dispozitiv', () => {
    expect(Object.keys(parse(chosenDark)).length).toBeGreaterThan(20);
    expect(parse(chosenDark)).toEqual(parse(autoDark));
  });
});
