// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Verifică automat contrastul culorilor din tokens.css (WCAG 1.4.3: minimum 4.5:1 pentru text).
const css = readFileSync(new URL('../src/tokens.css', import.meta.url), 'utf8');
const tokens = Object.fromEntries(
  [...css.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})/g)].map((m) => [m[1]!, m[2]!]),
);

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
