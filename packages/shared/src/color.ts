/*
 * Culorile instituției (branding): verificarea contrastului după WCAG 2.1.
 * Aceeași regulă pe server (refuză culoarea) și în pagină (explică pe loc).
 */

export const HEX_COLOR = /^#[0-9a-f]{6}$/i;

/** Contrastul minim pentru text normal (WCAG 2.1 AA, criteriul 1.4.3). */
export const MIN_CONTRAST = 4.5;

/** Fundalurile pe care apare culoarea principală: alb (carduri) și gri-deschis (pagină). */
const BACKGROUNDS = ['#ffffff', '#f4f6f8'] as const;

function channels(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Luminanța relativă (WCAG): 0 = negru, 1 = alb. */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = channels(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Raportul de contrast între două culori (1 … 21). */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x) as [
    number,
    number,
  ];
  return (hi + 0.05) / (lo + 0.05);
}

/** Aceeași nuanță, mai închisă (pentru „mouse peste buton”). */
export function darken(hex: string, amount = 0.12): string {
  return `#${channels(hex)
    .map((c) =>
      Math.max(0, Math.round(c * (1 - amount)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

export interface BrandColorCheck {
  ok: boolean;
  /** Cel mai slab contrast: text alb pe butoane, sau culoarea ca text pe fundalurile paginii. */
  contrast: number;
}

/**
 * O culoare principală e acceptată dacă textul alb de pe butoane și linkurile colorate
 * pe fundalurile paginii au contrast de cel puțin 4,5:1.
 */
export function checkBrandColor(hex: string): BrandColorCheck {
  if (!HEX_COLOR.test(hex)) return { ok: false, contrast: 0 };
  const contrast = Math.min(...BACKGROUNDS.map((bg) => contrastRatio(hex, bg)));
  return { ok: contrast >= MIN_CONTRAST, contrast: Math.round(contrast * 100) / 100 };
}
