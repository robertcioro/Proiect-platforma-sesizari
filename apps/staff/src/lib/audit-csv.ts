/** Ce întoarce API-ul la exportul jurnalului de audit (pentru un control). */
export interface AuditExport {
  institution: string;
  exportedAt: string;
  filter: { action?: string; from?: string; to?: string };
  rows: {
    id: number;
    createdAt: string;
    action: string;
    entityType: string;
    entityId: string | null;
    actorName: string | null;
    actorEmail: string | null;
    metadata: Record<string, unknown>;
    ipAddress: string | null;
    rowHash: string | null;
  }[];
  truncated: boolean;
  integrity: { checked: number; intact: boolean; brokenAt: string | null };
  lastHash: string | null;
}

type T = (key: string, values?: Record<string, string | number>) => string;

/**
 * O celulă CSV: între ghilimele, cu ghilimelele dublate. Textele care încep cu = + - @
 * primesc un apostrof, ca Excel să nu le execute ca formule (protecție „CSV injection”).
 */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let s = String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

/**
 * Fișierul pentru control: întâi un antet (instituția, când, ce filtre, verificarea lanțului și
 * amprenta ultimului rând), apoi tabelul, cele mai vechi primele. Separator „;” și BOM, ca Excel
 * în română să-l deschidă direct, cu diacritice.
 */
export function buildAuditCsv(
  data: AuditExport,
  t: T,
  actionLabel: (code: string) => string,
  formatDateTime: (iso: string) => string,
): string {
  const line = (...cells: unknown[]) => cells.map(csvCell).join(';');
  const f = data.filter;
  const period = f.from || f.to ? `${f.from ?? '…'} – ${f.to ?? '…'}` : t('csv.allTime');
  const head = [
    line(t('csv.title')),
    line(t('csv.institution'), data.institution),
    line(t('csv.exportedAt'), formatDateTime(data.exportedAt)),
    line(t('csv.period'), period),
    line(t('csv.actionFilter'), f.action ? actionLabel(f.action) : t('allActions')),
    line(
      t('csv.chain'),
      data.integrity.intact
        ? t('csv.chainIntact', { count: data.integrity.checked })
        : t('csv.chainBroken', {
            when: data.integrity.brokenAt ? formatDateTime(data.integrity.brokenAt) : '—',
          }),
    ),
    line(t('csv.lastHash'), data.lastHash ?? '—'),
    ...(data.truncated ? [line(t('csv.truncated', { count: data.rows.length }))] : []),
    '',
    line(
      t('csv.colWhen'),
      t('csv.colWho'),
      t('csv.colEmail'),
      t('csv.colAction'),
      t('csv.colCode'),
      t('csv.colEntity'),
      t('csv.colDetails'),
      t('csv.colIp'),
      t('csv.colHash'),
    ),
  ];
  const rows = data.rows.map((r) =>
    line(
      formatDateTime(r.createdAt),
      r.actorName ?? t('system'),
      r.actorEmail,
      actionLabel(r.action),
      r.action,
      r.entityId ? `${r.entityType} ${r.entityId}` : r.entityType,
      Object.entries(r.metadata)
        .map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`)
        .join(' · '),
      r.ipAddress,
      r.rowHash,
    ),
  );
  return `\uFEFF${[...head, ...rows].join('\r\n')}\r\n`;
}
