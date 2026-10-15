import 'server-only';
import type { ReportStatus, StaffRole } from '@sesizo/shared';
import { cookies } from 'next/headers';
import { apiInternalUrl } from './config';

export interface Me {
  id: string;
  name: string;
  email: string;
  role: StaffRole;
  institution: { id: string; name: string; slug: string };
}

export interface ReportListItem {
  id: string;
  code: string;
  status: ReportStatus;
  category: { id: string; name: string };
  title: string | null;
  description: string | null;
  address: string | null;
  location: { lat: number; lng: number };
  createdAt: string;
  dueAt: string;
  isOverdue: boolean;
  isMine: boolean;
  photoCount: number;
}

export interface HistoryEntry {
  fromStatus: ReportStatus | null;
  toStatus: ReportStatus;
  actorName: string | null;
  note: string | null;
  publicNote: string | null;
  createdAt: string;
}

export interface NoteEntry {
  text: string;
  author: string | null;
  createdAt: string;
}

export interface ReportDetail extends Omit<ReportListItem, 'photoCount' | 'isMine'> {
  citizenFeedback: 'satisfied' | 'unsatisfied' | null;
  notes: NoteEntry[];
  reporterEmail: string | null;
  suggestedDepartmentId: string | null;
  department: { id: string; name: string } | null;
  assignee: { id: string; name: string } | null;
  redirectedTo: string | null;
  attachments: Array<{ id: string; kind: string; width: number; height: number }>;
  history: HistoryEntry[];
}

export interface NamedItem {
  id: string;
  name: string;
}

export interface Template {
  id: string;
  title: string;
  body: string;
}

export interface ReportStats {
  newToday: number;
  toValidate: number;
  inProgress: number;
  overdue: number;
  avgResolutionDays: number | null;
}

type Result<T> = { ok: true; data: T } | { ok: false; status: 401 | 403 | 404 };

/** Cerere de pe server către API, cu cookie-ul de sesiune al utilizatorului. */
async function apiGet<T>(path: string): Promise<Result<T>> {
  const sid = (await cookies()).get('sid')?.value;
  if (!sid) return { ok: false, status: 401 };
  const res = await fetch(`${apiInternalUrl()}${path}`, {
    headers: { Cookie: `sid=${sid}` },
    cache: 'no-store',
  });
  if (res.status === 401 || res.status === 403 || res.status === 404) {
    return { ok: false, status: res.status };
  }
  if (!res.ok) throw new Error(`API ${path}: ${res.status}`);
  return { ok: true, data: (await res.json()) as T };
}

export async function getMe(): Promise<Me | null> {
  const r = await apiGet<Me>('/auth/me');
  return r.ok ? r.data : null;
}

export type ReportFilter = 'all' | 'new' | 'overdue' | 'mine';

export function getReports(filter: ReportFilter, q: string | undefined) {
  const params = new URLSearchParams({ filter });
  if (q) params.set('q', q);
  return apiGet<ReportListItem[]>(`/reports?${params}`);
}

export const getReportStats = () => apiGet<ReportStats>('/reports/stats');

export function getReport(id: string) {
  return apiGet<ReportDetail>(`/reports/${encodeURIComponent(id)}`);
}

export const getDepartments = () =>
  apiGet<Array<NamedItem & { email: string | null }>>('/departments');
export const getStaff = () => apiGet<Array<NamedItem & { role: StaffRole }>>('/staff');
export const getTemplates = () => apiGet<Template[]>('/response-templates');

export interface FieldTask {
  id: string;
  code: string;
  status: ReportStatus;
  title: string;
  category: string;
  address: string | null;
  location: { lat: number; lng: number };
  dueAt: string;
  isOverdue: boolean;
}

export interface FieldList {
  counts: { mine: number; team: number };
  hasTeam: boolean;
  items: FieldTask[];
}

export interface FieldTaskDetail extends FieldTask {
  description: string | null;
  isMine: boolean;
  canClaim: boolean;
  attachments: Array<{ id: string; kind: 'citizen' | 'before' | 'after' }>;
  notes: NoteEntry[];
}

export const getFieldTasks = (scope: 'mine' | 'team') =>
  apiGet<FieldList>(`/field/tasks?scope=${scope}`);
export const getFieldTask = (id: string) =>
  apiGet<FieldTaskDetail>(`/field/tasks/${encodeURIComponent(id)}`);
