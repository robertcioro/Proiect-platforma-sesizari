/*
 * Iconița unei categorii, aleasă după nume (categoriile le definește fiecare primărie).
 * Culoarea vine din paleta categoriilor (--cat-N-*), după poziție, în ordine fixă.
 * Doar decor (aria-hidden): numele categoriei e scris alături.
 */

type Kind = 'road' | 'light' | 'trash' | 'green' | 'animal' | 'water' | 'traffic' | 'other';

const RULES: Array<[RegExp, Kind]> = [
  [/drum|trotuar|strad|groap|asfalt/, 'road'],
  [/ilumin|bec|lumin|stalp/, 'light'],
  [/salubr|gunoi|deseu|container|curat/, 'trash'],
  [/verde|verzi|parc|copac|arbor|gradin/, 'green'],
  [/caini|animal|pisic|maidan/, 'animal'],
  [/apa|canal|inunda|scurger/, 'water'],
  [/semaf|trafic|parcar|indicator|circula/, 'traffic'],
];

/** Felul iconiței pentru un nume de categorie (fără diacritice, litere mici). */
export function categoryKind(name: string): Kind {
  const n = name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  return RULES.find(([re]) => re.test(n))?.[1] ?? 'other';
}

const PATHS: Record<Kind, string> = {
  // Con de semnalizare (lucrări la drum).
  road: 'M10 3h4l5 17H5L10 3zM7.6 11h8.8M6.4 15.5h11.2M3 20h18',
  light:
    'M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.8.8 1 1.5 1 2.5h6c0-1 .2-1.7 1-2.5A6 6 0 0 0 12 3z',
  trash: 'M4 7h16M10 11v6M14 11v6M5 7l1 13h12l1-13M9 7V4h6v3',
  green: 'M12 22V12M12 12C7 12 5 8 5 4c4 0 7 2 7 8zM12 14c0-5 3-7 7-7 0 4-2 7-7 7z',
  animal:
    'M8.5 10a1.8 2.2 0 1 0 0-.01M15.5 10a1.8 2.2 0 1 0 0-.01M5 14a1.6 2 0 1 0 0-.01M19 14a1.6 2 0 1 0 0-.01M12 14c-2.5 0-4.5 2.2-4.5 4.2 0 1.4 1.2 1.8 2.3 1.8.9 0 1.4-.5 2.2-.5s1.3.5 2.2.5c1.1 0 2.3-.4 2.3-1.8 0-2-2-4.2-4.5-4.2z',
  water: 'M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z',
  traffic: 'M8 2h8v20H8zM12 6h.01M12 12h.01M12 18h.01',
  other: 'M5 12h.01M12 12h.01M19 12h.01',
};

export function CategoryIcon({
  name,
  index,
  size = 22,
  className,
}: {
  name: string;
  /** Poziția categoriei în listă: alege culoarea din paletă (1–6, apoi de la capăt). */
  index: number;
  size?: number;
  className?: string;
}) {
  const slot = (index % 6) + 1;
  const kind = categoryKind(name);
  return (
    <span
      // Felul iconiței dă mica animație la atingere (becul se aprinde, frunza se mișcă…).
      className={['ui-cat-icon', `ui-cat-icon--${kind}`, className].filter(Boolean).join(' ')}
      style={{ background: `var(--cat-${slot}-bg)`, color: `var(--cat-${slot}-fg)` }}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 24 24"
        width={size}
        height={size}
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d={PATHS[kind]} />
      </svg>
    </span>
  );
}
