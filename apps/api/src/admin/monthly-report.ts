import { createRequire } from 'node:module';
import PDFDocument from 'pdfkit';

/*
 * Raportul lunar pentru primar (PDF, o pagină A4): cifrele lunii față de luna dinainte, graficul
 * pe zile, categoriile și departamentele. Fără date personale (doar cifre). Fontul Noto Sans
 * (licență OFL) are toate diacriticele românești (ș, ț cu virgulă).
 */

const require = createRequire(import.meta.url);
const FONT = require.resolve('@expo-google-fonts/noto-sans/400Regular/NotoSans_400Regular.ttf');
const FONT_BOLD = require.resolve('@expo-google-fonts/noto-sans/700Bold/NotoSans_700Bold.ttf');

// Aceleași culori ca graficul din panou (verificate pentru daltonism și contrast pe alb).
const RECEIVED = '#2a78d6';
const RESOLVED = '#eb6834';
const INK = '#101828';
const MUTED = '#475467';
const LINE = '#e4e7ec';
const SURFACE = '#f2f4f7';

export interface MonthlyTotals {
  received: number;
  resolved: number;
  onTimeRate: number | null;
  avgResolutionDays: number | null;
  overdueNow: number;
  satisfied: number;
  unsatisfied: number;
}

export interface MonthlyReportInput {
  institution: string;
  product: string;
  monthLabel: string;
  logo: Buffer | null;
  totals: MonthlyTotals;
  previous: MonthlyTotals;
  daily: Array<{ day: string; received: number; resolved: number }>;
  byCategory: Array<{
    name: string;
    received: number;
    resolved: number;
    avgResolutionDays: number | null;
  }>;
  byDepartment: Array<{ name: string; assigned: number; resolved: number; openNow: number }>;
  generatedAt: Date;
}

const nf = new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 1 });
const days = (v: number | null) => (v === null ? '—' : `${nf.format(v)} zile`);
const pct = (v: number | null) => (v === null ? '—' : `${nf.format(v)}%`);
const satisfaction = (t: MonthlyTotals) =>
  t.satisfied + t.unsatisfied === 0
    ? null
    : Math.round((t.satisfied / (t.satisfied + t.unsatisfied)) * 100);

function vsPrevious(cur: number, prev: number): string {
  if (prev === 0) return cur === 0 ? 'la fel ca luna trecută' : 'luna trecută: 0';
  const p = Math.round(((cur - prev) / prev) * 100);
  return p === 0 ? 'la fel ca luna trecută' : `${p > 0 ? '+' : ''}${p}% față de luna trecută`;
}

export function monthlyPdf(input: MonthlyReportInput): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 48,
      info: {
        Title: `Raport lunar – ${input.institution} – ${input.monthLabel}`,
        Author: input.product,
      },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.registerFont('regular', FONT);
    doc.registerFont('bold', FONT_BOLD);

    const left = doc.page.margins.left;
    const width = doc.page.width - left - doc.page.margins.right;
    let y = doc.page.margins.top;

    // Antet: stema, instituția, luna.
    let textX = left;
    if (input.logo) {
      try {
        doc.image(input.logo, left, y, { fit: [52, 52] });
        textX = left + 64;
      } catch {
        // O stemă care nu se poate citi nu oprește raportul.
      }
    }
    doc
      .font('bold')
      .fontSize(18)
      .fillColor(INK)
      .text(input.institution, textX, y, {
        width: width - (textX - left),
      });
    doc
      .font('regular')
      .fontSize(11)
      .fillColor(MUTED)
      .text(`Raport lunar · ${input.monthLabel}`, textX, doc.y + 2);
    y = Math.max(doc.y, y + 52) + 18;

    // Cifrele lunii (6 casete, 3 pe rând).
    const t = input.totals;
    const prevSat = satisfaction(input.previous);
    const kpis: Array<[string, string, string]> = [
      ['Sesizări primite', nf.format(t.received), vsPrevious(t.received, input.previous.received)],
      ['Rezolvate', nf.format(t.resolved), vsPrevious(t.resolved, input.previous.resolved)],
      ['Rezolvate în termen', pct(t.onTimeRate), `luna trecută: ${pct(input.previous.onTimeRate)}`],
      [
        'Timp mediu de rezolvare',
        days(t.avgResolutionDays),
        `luna trecută: ${days(input.previous.avgResolutionDays)}`,
      ],
      ['Întârziate acum', nf.format(t.overdueNow), 'sesizări peste termen, azi'],
      [
        'Cetățeni mulțumiți',
        pct(satisfaction(t)),
        `luna trecută: ${pct(prevSat)} · ${t.satisfied + t.unsatisfied} răspunsuri`,
      ],
    ];
    const gap = 10;
    const boxW = (width - gap * 2) / 3;
    const boxH = 70;
    kpis.forEach(([label, value, hint], i) => {
      const bx = left + (i % 3) * (boxW + gap);
      const by = y + Math.floor(i / 3) * (boxH + gap);
      doc.roundedRect(bx, by, boxW, boxH, 10).fill(SURFACE);
      doc
        .font('regular')
        .fontSize(9)
        .fillColor(MUTED)
        .text(label, bx + 12, by + 10, { width: boxW - 24 });
      doc
        .font('bold')
        .fontSize(20)
        .fillColor(INK)
        .text(value, bx + 12, by + 24, { width: boxW - 24 });
      doc
        .font('regular')
        .fontSize(8)
        .fillColor(MUTED)
        .text(hint, bx + 12, by + 51, { width: boxW - 24 });
    });
    y += boxH * 2 + gap + 22;

    // Graficul pe zile: bare grupate (primite, rezolvate), cu legendă.
    doc.font('bold').fontSize(12).fillColor(INK).text('Sesizări pe zile', left, y);
    const legendY = y + 3;
    const legend = (x: number, color: string, label: string) => {
      doc.roundedRect(x, legendY, 9, 9, 2).fill(color);
      doc
        .font('regular')
        .fontSize(9)
        .fillColor(MUTED)
        .text(label, x + 13, legendY - 1);
    };
    legend(left + width - 150, RECEIVED, 'Primite');
    legend(left + width - 75, RESOLVED, 'Rezolvate');
    y += 22;
    const chartH = 110;
    const n = Math.max(1, input.daily.length);
    const max = Math.max(1, ...input.daily.flatMap((d) => [d.received, d.resolved]));
    const slot = width / n;
    const barW = Math.max(1, Math.min(8, slot / 2 - 1));
    doc
      .moveTo(left, y + chartH)
      .lineTo(left + width, y + chartH)
      .lineWidth(0.8)
      .stroke(LINE);
    input.daily.forEach((d, i) => {
      const cx = left + slot * i + slot / 2;
      const hr = (d.received / max) * chartH;
      const hs = (d.resolved / max) * chartH;
      if (hr > 0) doc.rect(cx - barW - 0.5, y + chartH - hr, barW, hr).fill(RECEIVED);
      if (hs > 0) doc.rect(cx + 0.5, y + chartH - hs, barW, hs).fill(RESOLVED);
    });
    doc.font('regular').fontSize(8).fillColor(MUTED);
    doc.text(`maxim ${max} pe zi`, left, y - 2);
    const first = input.daily[0]?.day.slice(8, 10);
    const last = input.daily.at(-1)?.day.slice(8, 10);
    if (first) doc.text(first, left, y + chartH + 4);
    if (last) doc.text(last, left + width - 20, y + chartH + 4, { width: 20, align: 'right' });
    y += chartH + 26;

    // Tabele.
    const table = (title: string, head: string[], rows: string[][], widths: number[]) => {
      doc.font('bold').fontSize(12).fillColor(INK).text(title, left, y);
      y = doc.y + 6;
      const row = (cells: string[], bold: boolean) => {
        let x = left;
        cells.forEach((c, i) => {
          doc
            .font(bold ? 'bold' : 'regular')
            .fontSize(9)
            .fillColor(bold ? MUTED : INK)
            .text(c, x + 4, y, {
              width: widths[i]! - 8,
              align: i === 0 ? 'left' : 'right',
              lineBreak: false,
              ellipsis: true,
            });
          x += widths[i]!;
        });
        y += 16;
        doc
          .moveTo(left, y - 3)
          .lineTo(left + width, y - 3)
          .lineWidth(0.5)
          .stroke(LINE);
      };
      row(head, true);
      if (!rows.length) {
        doc
          .font('regular')
          .fontSize(9)
          .fillColor(MUTED)
          .text('Nicio sesizare în această lună.', left + 4, y);
        y += 16;
      }
      rows.forEach((r) => row(r, false));
      y += 10;
    };
    const w4 = [width * 0.46, width * 0.18, width * 0.18, width * 0.18];
    table(
      'Pe categorii',
      ['Categoria', 'Primite', 'Rezolvate', 'Timp mediu'],
      input.byCategory
        .slice(0, 8)
        .map((c) => [c.name, String(c.received), String(c.resolved), days(c.avgResolutionDays)]),
      w4,
    );
    table(
      'Pe departamente',
      ['Departamentul', 'Primite', 'Rezolvate', 'Deschise acum'],
      input.byDepartment
        .slice(0, 8)
        .map((d) => [d.name, String(d.assigned), String(d.resolved), String(d.openNow)]),
      w4,
    );

    // Subsol, sub zona de conținut (fără margine jos, ca să nu se deschidă o pagină nouă).
    doc.page.margins.bottom = 0;
    const generated = new Intl.DateTimeFormat('ro-RO', {
      timeZone: 'Europe/Bucharest',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(input.generatedAt);
    doc
      .font('regular')
      .fontSize(8)
      .fillColor(MUTED)
      .text(
        `Generat pe ${generated} · ${input.product} · Cifrele nu conțin date personale.`,
        left,
        doc.page.height - 40,
        {
          width,
          align: 'center',
          lineBreak: false,
        },
      );
    doc.end();
  });
}
