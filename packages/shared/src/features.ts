/**
 * Funcțiile pe care proprietarul platformei le poate porni sau opri pentru fiecare instituție.
 * Implicit toate sunt pornite: o cheie lipsă înseamnă „pornit” (instituțiile vechi nu se schimbă).
 * Oprirea e verificată pe server (nu doar ascunsă în interfață).
 */
export const FEATURES = [
  // Rolul „executant” și vederea de teren. Oprit: conturile executanților nu mai pot intra.
  'fieldTeam',
  // Harta publică a sesizărilor (și pagina unei sesizări de pe hartă).
  'publicMap',
  // „Mă afectează și pe mine”: sesizări similare în apropiere și susținerea lor.
  'supporters',
  // „Sesizările mele”: lista pe email a sesizărilor unui cetățean.
  'myReports',
  // Rapoartele pentru conducere și exportul CSV.
  'dashboard',
  // Numărul de înregistrare automat (unele instituții au registratura lor).
  'registry',
  // Redirecționarea unei sesizări către altă instituție.
  'redirect',
] as const;

export type FeatureKey = (typeof FEATURES)[number];
export type Features = Record<FeatureKey, boolean>;

/** Funcțiile unei instituții, din ce e salvat (cheile lipsă sau greșite → pornit). */
export function resolveFeatures(stored: unknown): Features {
  const raw = (stored && typeof stored === 'object' ? stored : {}) as Record<string, unknown>;
  return Object.fromEntries(FEATURES.map((k) => [k, raw[k] !== false])) as Features;
}
