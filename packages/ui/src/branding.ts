import type { CSSProperties } from 'react';

/** Ce poate configura o instituție (salvat în institutions.branding). */
export interface Branding {
  actionColor?: string;
  actionHoverColor?: string;
  /** Stema instituției (dacă are): versiunea intră în adresa imaginii (cache). */
  logo?: { version: number; width: number; height: number } | null;
}

const HEX = /^#[0-9a-f]{6}$/i;

/**
 * Transformă brandingul instituției în variabile CSS (pe elementul rădăcină al paginii).
 * Acceptă doar culori hex valide: o valoare greșită sau rău-intenționată din baza de date
 * nu poate injecta CSS.
 */
export function brandingStyle(branding: Branding | null | undefined): CSSProperties {
  const style: Record<string, string> = {};
  if (branding?.actionColor && HEX.test(branding.actionColor)) {
    style['--color-action'] = branding.actionColor;
    style['--color-focus'] = branding.actionColor;
  }
  if (branding?.actionHoverColor && HEX.test(branding.actionHoverColor)) {
    style['--color-action-hover'] = branding.actionHoverColor;
  }
  return style as CSSProperties;
}
