import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import messages from '../messages/ro.json';
import { buildAuditCsv, csvCell, type AuditExport } from '../src/lib/audit-csv';
import { formatDateTime } from '../src/lib/format';

const t = createTranslator({ locale: 'ro', messages, namespace: 'audit' });
const tt = (k: string, v?: Record<string, string | number>) =>
  (t as unknown as (k: string, v?: Record<string, string | number>) => string)(k, v);
const actions = messages.audit.actions as Record<string, string>;
const label = (code: string) => actions[code.replaceAll('.', '__')] ?? code;

const DATA: AuditExport = {
  institution: 'Primăria Exemplu',
  exportedAt: '2026-11-03T10:00:00Z',
  filter: { from: '2026-10-01', to: '2026-10-31' },
  rows: [
    {
      id: 1,
      createdAt: '2026-10-05T08:30:00Z',
      action: 'user.created',
      entityType: 'user',
      entityId: 'u-1',
      actorName: 'Ana Ionescu',
      actorEmail: 'ana@exemplu.test',
      metadata: { role: 'operator' },
      ipAddress: '10.0.0.1',
      rowHash: 'a'.repeat(64),
    },
    {
      id: 2,
      createdAt: '2026-10-06T09:00:00Z',
      action: 'report.rejected',
      entityType: 'report',
      entityId: 'r-1',
      actorName: null,
      actorEmail: null,
      metadata: { reason: '=HYPERLINK("http://rau")' },
      ipAddress: null,
      rowHash: 'b'.repeat(64),
    },
  ],
  truncated: false,
  integrity: { checked: 42, intact: true, brokenAt: null },
  lastHash: 'c'.repeat(64),
};

describe('fișierul de control al jurnalului (CSV)', () => {
  it('are antetul (organizație, perioadă, verificare, amprentă) și tabelul în română', () => {
    const csv = buildAuditCsv(DATA, tt, label, formatDateTime);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    const lines = csv.slice(1).split('\r\n');
    expect(lines[0]).toBe('"Jurnal de audit"');
    expect(lines[1]).toBe('"Organizația";"Primăria Exemplu"');
    expect(lines[3]).toBe('"Perioada";"2026-10-01 – 2026-10-31"');
    expect(lines[5]).toBe('"Verificarea jurnalului";"Intact (42 înregistrări verificate)"');
    expect(lines[6]).toContain('c'.repeat(64));
    expect(lines[8]).toContain('"Data și ora";"Cine";"Email";"Acțiune"');
    expect(lines[9]).toContain(
      '"Ana Ionescu";"ana@exemplu.test";"Utilizator creat";"user.created"',
    );
    expect(lines[9]).toContain('"role: operator"');
    // Fără autor: cetățean sau sistem.
    expect(lines[10]).toContain('"Cetățean / sistem"');
  });

  it('un text care începe cu „=” nu devine formulă în Excel', () => {
    expect(csvCell('=SUM(A1)')).toBe(`"'=SUM(A1)"`);
    expect(csvCell('-1')).toBe(`"'-1"`);
    expect(csvCell('spune "da"')).toBe('"spune ""da"""');
    const csv = buildAuditCsv(
      {
        ...DATA,
        rows: [{ ...DATA.rows[1]!, metadata: {}, entityType: '=cmd', entityId: null }],
      },
      tt,
      label,
      formatDateTime,
    );
    expect(csv).toContain(`"'=cmd"`);
  });

  it('spune clar dacă jurnalul a fost modificat sau dacă fișierul e trunchiat', () => {
    const csv = buildAuditCsv(
      {
        ...DATA,
        filter: {},
        truncated: true,
        integrity: { checked: 3, intact: false, brokenAt: '2026-10-06T09:00:00Z' },
      },
      tt,
      label,
      formatDateTime,
    );
    expect(csv).toContain('"Toată perioada"');
    expect(csv).toContain('Modificat în afara aplicației');
    expect(csv).toContain('doar pe primele 2');
  });
});
