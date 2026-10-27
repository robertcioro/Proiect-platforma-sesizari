import type { InstitutionStats } from './platform-stats.service.js';

/**
 * Textul raportului de luni dimineață, din cifre (fără servicii externe, fără inteligență
 * artificială): ce a intrat, ce s-a rezolvat, cine s-a descurcat cel mai bine, cine are nevoie
 * de atenție. Doar instituțiile lansate.
 */

const nf = new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 1 });

/** „o sesizare”, „3 sesizări”, „21 de sesizări” (regula numeralelor din română). */
export function plural(n: number, one: string, few: string): string {
  if (n === 1) return `o ${one}`;
  const rest = n % 100;
  return n === 0 || (rest >= 1 && rest <= 19)
    ? `${nf.format(n)} ${few}`
    : `${nf.format(n)} de ${few}`;
}

function change(cur: number, prev: number): string {
  if (prev === 0) return cur === 0 ? 'la fel ca săptămâna dinainte' : 'prima săptămână cu sesizări';
  const pct = Math.round(((cur - prev) / prev) * 100);
  if (pct === 0) return 'la fel ca săptămâna dinainte';
  return `${pct > 0 ? '+' : ''}${pct}% față de săptămâna dinainte`;
}

export interface WeeklyReport {
  subject: string;
  paragraphs: string[];
}

export function weeklyReport(all: InstitutionStats[]): WeeklyReport {
  const list = all.filter((i) => i.state === 'active');
  const received = list.reduce((n, i) => n + i.received, 0);
  const receivedPrev = list.reduce((n, i) => n + i.receivedPrev, 0);
  const resolved = list.reduce((n, i) => n + i.resolved, 0);
  const overdue = list.reduce((n, i) => n + i.overdue, 0);
  const drafts = all.filter((i) => i.state === 'draft');

  const paragraphs = [
    'Bună dimineața,',
    `Săptămâna trecută, pe platformă au intrat ${plural(received, 'sesizare', 'sesizări')} (${change(received, receivedPrev)}) și s-au rezolvat ${plural(resolved, 'sesizare', 'sesizări')}.`,
  ];

  // Cel mai bine: cele mai multe rezolvări, apoi cel mai rapid.
  const best = [...list]
    .filter((i) => i.resolved > 0)
    .sort((a, b) => b.resolved - a.resolved || (a.avgDays ?? 99) - (b.avgDays ?? 99))[0];
  if (best) {
    paragraphs.push(
      `Cel mai bine s-a descurcat ${best.name}: a rezolvat ${plural(best.resolved, 'sesizare', 'sesizări')}${
        best.avgDays !== null ? `, în medie în ${nf.format(best.avgDays)} zile` : ''
      }.`,
    );
  }

  // Cine are nevoie de atenție: scor sub 75, cu motivul principal.
  const weak = [...list]
    .filter((i) => i.health.level !== 'good')
    .sort((a, b) => a.health.score - b.health.score);
  if (weak.length) {
    paragraphs.push(
      'De urmărit:\n' +
        weak
          .slice(0, 5)
          .map(
            (i) =>
              `• ${i.name}: scor ${i.health.score}/100${reasonText(i) ? `, ${reasonText(i)}` : ''}.`,
          )
          .join('\n'),
    );
  } else if (list.length) {
    paragraphs.push('Toate instituțiile arată bine (scor de sănătate de cel puțin 75).');
  }
  if (overdue > 0) {
    paragraphs.push(
      `Acum sunt ${plural(overdue, 'sesizare întârziată', 'sesizări întârziate')} pe toată platforma.`,
    );
  }
  if (drafts.length) {
    paragraphs.push(
      `În pregătire: ${drafts.map((d) => `${d.name} (pasul ${d.onboardingStep} din 7)`).join(', ')}.`,
    );
  }
  paragraphs.push('Detaliile sunt în tabloul de bord:');

  return {
    subject: `Săptămâna pe platformă: ${plural(received, 'sesizare', 'sesizări')}, ${plural(resolved, 'rezolvată', 'rezolvate')}`,
    paragraphs,
  };
}

function reasonText(i: InstitutionStats): string | null {
  const r = i.health.reasons[0];
  if (!r) return null;
  switch (r.key) {
    case 'overdue':
      return `${plural(r.overdue, 'sesizare întârziată', 'sesizări întârziate')}`;
    case 'slow':
      return `rezolvă în medie în ${nf.format(r.days)} zile`;
    case 'noResolutions':
      return 'nicio rezolvare în ultimele 90 de zile';
    case 'inactive':
      return r.days === null
        ? 'nimeni nu s-a autentificat încă'
        : `nicio autentificare de ${r.days} zile`;
    case 'unsatisfied':
      return `${r.percent}% dintre cetățeni nemulțumiți`;
    case 'noFeedback':
      return 'încă nicio părere de la cetățeni';
    case 'noAdmin':
      return 'fără administrator activ';
  }
}
