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
  description: string | null;
  address: string | null;
  location: { lat: number; lng: number };
  createdAt: string;
  dueAt: string;
  isOverdue: boolean;
  photoCount: number;
}

export interface ReportDetail extends Omit<ReportListItem, 'photoCount'> {
  reporterEmail: string | null;
  attachments: Array<{ id: string; kind: string; width: number; height: number }>;
}

export interface ReportStats {
  newToday: number;
  toValidate: number;
  inProgress: number;
  overdue: number;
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

export type ReportFilter = 'all' | 'new' | 'overdue';

export function getReports(filter: ReportFilter, q: string | undefined) {
  const params = new URLSearchParams({ filter });
  if (q) params.set('q', q);
  return apiGet<ReportListItem[]>(`/reports?${params}`);
}

export const getReportStats = () => apiGet<ReportStats>('/reports/stats');

export function getReport(id: string) {
  return apiGet<ReportDetail>(`/reports/${encodeURIComponent(id)}`);
}
