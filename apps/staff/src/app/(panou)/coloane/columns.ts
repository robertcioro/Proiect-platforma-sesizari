/** Coloanele: fiecare adună unul sau mai multe statusuri. */
export const COLUMNS = [
  { key: 'new', statuses: ['new'] },
  { key: 'validated', statuses: ['validated', 'assigned'] },
  { key: 'in_progress', statuses: ['in_progress'] },
  { key: 'resolved', statuses: ['resolved'] },
] as const;
export type ColumnKey = (typeof COLUMNS)[number]['key'];
