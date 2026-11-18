/**
 * Funcțiile pe care proprietarul platformei le poate porni sau opri pentru fiecare instituție.
 * Implicit sunt pornite (o cheie lipsă înseamnă „pornit”, instituțiile vechi nu se schimbă), în afară
 * de cele noi din OFF_BY_DEFAULT, care pornesc doar când le alege proprietarul.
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
  // Programări online la ghișeu și audiențe (docs/spec-programari.md). Implicit oprită.
  'appointments',
  // Harta orașului: avarii, anunțuri, lucrări, investiții, evenimente, obiective. Implicit oprită.
  'cityMap',
] as const;

export type FeatureKey = (typeof FEATURES)[number];

/** Funcțiile care sunt oprite până le pornește proprietarul platformei. */
export const OFF_BY_DEFAULT: ReadonlySet<FeatureKey> = new Set<FeatureKey>([
  'appointments',
  'cityMap',
]);
export type Features = Record<FeatureKey, boolean>;

/**
 * Funcțiile unei instituții, din ce e salvat: cheile lipsă sau greșite → pornit, în afară de cele
 * din OFF_BY_DEFAULT, care sunt pornite doar dacă valoarea salvată e exact „true”.
 */
export function resolveFeatures(stored: unknown): Features {
  const raw = (stored && typeof stored === 'object' ? stored : {}) as Record<string, unknown>;
  return Object.fromEntries(
    FEATURES.map((k) => [k, OFF_BY_DEFAULT.has(k) ? raw[k] === true : raw[k] !== false]),
  ) as Features;
}
