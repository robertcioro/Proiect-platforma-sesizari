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

/** Tipurile de instituții din asistentul „Implementează primărie nouă”. */
export const INSTITUTION_TYPES = ['municipiu', 'oras', 'comuna', 'cj', 'utilitati'] as const;
export type InstitutionType = (typeof INSTITUTION_TYPES)[number];

export interface StructureItem {
  category: string;
  examples: string;
  slaHours: number;
  /** Departamentul care primește implicit categoria (creat automat). */
  department: string;
}

/**
 * Structura de pornire pe tip de instituție: categorii, fiecare legată de un departament.
 * Proprietarul platformei o poate modifica în asistent înainte de lansare.
 */
export const STRUCTURE_BY_TYPE: Record<InstitutionType, readonly StructureItem[]> = {
  municipiu: [
    {
      category: 'Drumuri și trotuare',
      examples: 'Gropi, borduri, trotuare',
      slaHours: 240,
      department: 'Direcția Drumuri',
    },
    {
      category: 'Iluminat public',
      examples: 'Becuri arse, stâlpi',
      slaHours: 120,
      department: 'Serviciul Iluminat Public',
    },
    {
      category: 'Salubritate',
      examples: 'Gunoi, containere pline',
      slaHours: 72,
      department: 'Serviciul Salubrizare',
    },
    {
      category: 'Spații verzi',
      examples: 'Copaci, parcuri, iarbă',
      slaHours: 240,
      department: 'Direcția Spații Verzi',
    },
    {
      category: 'Câini fără stăpân',
      examples: 'Câini agresivi, haite',
      slaHours: 48,
      department: 'Serviciul Ecarisaj',
    },
    {
      category: 'Parcări și trafic',
      examples: 'Mașini abandonate, semne',
      slaHours: 120,
      department: 'Poliția Locală',
    },
    {
      category: 'Altele',
      examples: 'Orice altă problemă',
      slaHours: 720,
      department: 'Registratură',
    },
  ],
  oras: [
    {
      category: 'Drumuri',
      examples: 'Gropi, trotuare',
      slaHours: 240,
      department: 'Serviciul Tehnic',
    },
    {
      category: 'Iluminat',
      examples: 'Becuri arse, stâlpi',
      slaHours: 120,
      department: 'Serviciul Tehnic',
    },
    {
      category: 'Salubritate',
      examples: 'Gunoi, containere pline',
      slaHours: 72,
      department: 'Gospodărie Comunală',
    },
    {
      category: 'Spații verzi',
      examples: 'Copaci, parcuri',
      slaHours: 240,
      department: 'Gospodărie Comunală',
    },
    {
      category: 'Câini fără stăpân',
      examples: 'Câini agresivi, haite',
      slaHours: 48,
      department: 'Poliția Locală',
    },
    {
      category: 'Altele',
      examples: 'Orice altă problemă',
      slaHours: 720,
      department: 'Registratură',
    },
  ],
  comuna: [
    {
      category: 'Drumuri',
      examples: 'Gropi, podețe, șanțuri',
      slaHours: 240,
      department: 'Compartimentul Tehnic',
    },
    {
      category: 'Iluminat',
      examples: 'Becuri arse, stâlpi',
      slaHours: 120,
      department: 'Compartimentul Tehnic',
    },
    {
      category: 'Salubritate',
      examples: 'Gunoi, depozitări ilegale',
      slaHours: 120,
      department: 'Compartimentul Tehnic',
    },
    {
      category: 'Altele',
      examples: 'Orice altă problemă',
      slaHours: 720,
      department: 'Secretariat',
    },
  ],
  cj: [
    {
      category: 'Drumuri județene',
      examples: 'Gropi, acostamente',
      slaHours: 240,
      department: 'Direcția Drumuri Județene',
    },
    {
      category: 'Poduri și podețe',
      examples: 'Parapete, fisuri',
      slaHours: 240,
      department: 'Direcția Drumuri Județene',
    },
    {
      category: 'Semnalizare',
      examples: 'Indicatoare, marcaje',
      slaHours: 120,
      department: 'Serviciul Siguranța Circulației',
    },
    {
      category: 'Altele',
      examples: 'Orice altă problemă',
      slaHours: 720,
      department: 'Registratură',
    },
  ],
  utilitati: [
    {
      category: 'Avarie apă',
      examples: 'Țeavă spartă, fără apă',
      slaHours: 24,
      department: 'Dispecerat Apă',
    },
    {
      category: 'Canalizare',
      examples: 'Refulări, mirosuri',
      slaHours: 48,
      department: 'Dispecerat Canalizare',
    },
    {
      category: 'Capac lipsă',
      examples: 'Cămine descoperite',
      slaHours: 24,
      department: 'Echipa Intervenții',
    },
    {
      category: 'Calitatea apei',
      examples: 'Apă tulbure, gust',
      slaHours: 72,
      department: 'Laborator',
    },
    {
      category: 'Altele',
      examples: 'Orice altă problemă',
      slaHours: 720,
      department: 'Relații Clienți',
    },
  ],
};
