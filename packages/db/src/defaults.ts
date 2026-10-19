/**
 * Configurarea de pornire a unei instituții noi (create de super-admin sau în datele demo):
 * categoriile uzuale și câteva răspunsuri-șablon. Adminul instituției le poate schimba oricând.
 */
/** Categoriile de pornire (termenele în ore; maximum 30 de zile). */
export const DEFAULT_CATEGORIES = [
  { name: 'Drumuri', examples: 'Gropi, trotuare', slaHours: 240 },
  { name: 'Iluminat', examples: 'Becuri arse, stâlpi', slaHours: 120 },
  { name: 'Salubritate', examples: 'Gunoi, containere pline', slaHours: 72 },
  { name: 'Spații verzi', examples: 'Copaci, parcuri', slaHours: 240 },
  { name: 'Câini fără stăpân', examples: 'Câini agresivi, haite', slaHours: 48 },
  { name: 'Altele', examples: 'Orice altă problemă', slaHours: 720 },
] as const;

/** Răspunsuri-șablon de pornire (texte pentru cetățean). */
export const DEFAULT_TEMPLATES = [
  {
    title: 'Intervenție programată',
    body: 'Mulțumim pentru sesizare. Intervenția a fost programată și va fi efectuată în cel mai scurt timp.',
  },
  {
    title: 'Problemă rezolvată',
    body: 'Problema semnalată a fost rezolvată. Mulțumim că ne-ai ajutat să îmbunătățim orașul!',
  },
  {
    title: 'Informații insuficiente',
    body: 'Nu am putut identifica problema pe baza informațiilor primite. Te rugăm să trimiți o nouă sesizare, cu o poză și locul exact.',
  },
  {
    title: 'Competența altei instituții',
    body: 'Problema semnalată nu este în competența primăriei. Am transmis-o instituției responsabile, care o va prelua.',
  },
] as const;
