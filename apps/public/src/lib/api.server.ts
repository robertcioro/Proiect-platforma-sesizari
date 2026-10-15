import 'server-only';
import type { Branding } from '@sesizo/ui';

export interface InstitutionSummary {
  slug: string;
  name: string;
}

export interface InstitutionPage extends InstitutionSummary {
  branding: Branding;
  map: { lat: number; lng: number; zoom: number } | null;
  categories: Array<{ id: string; name: string; examples: string | null }>;
}

function apiUrl(path: string) {
  return `${process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:3001'}${path}`;
}

export async function getInstitutions(): Promise<InstitutionSummary[]> {
  const res = await fetch(apiUrl('/public/institutions'), { cache: 'no-store' });
  if (!res.ok) throw new Error(`API /public/institutions: ${res.status}`);
  return (await res.json()) as InstitutionSummary[];
}

/** null = primăria nu există (sau nu e listată). */
export async function getInstitution(slug: string): Promise<InstitutionPage | null> {
  if (!/^[a-z0-9-]{1,60}$/.test(slug)) return null;
  const res = await fetch(apiUrl(`/public/institutions/${slug}`), { cache: 'no-store' });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`API /public/institutions/${slug}: ${res.status}`);
  return (await res.json()) as InstitutionPage;
}

export interface TrackingView {
  code: string;
  /** Autorul sesizării sau un susținător (link doar pentru citit). */
  viewer: 'reporter' | 'supporter';
  supporters: number;
  /** Sesizarea a fost unită cu alta (aceeași problemă): linkul spre sesizarea păstrată. */
  mergedInto: { code: string; trackingToken: string } | null;
  institution: { slug: string; name: string };
  status:
    | 'new'
    | 'validated'
    | 'assigned'
    | 'in_progress'
    | 'resolved'
    | 'rejected'
    | 'redirected'
    | 'closed';
  title: string;
  category: string;
  address: string | null;
  department: string | null;
  redirectedTo: string | null;
  createdAt: string;
  legalDeadline: string;
  hasPhoto: boolean;
  hasAfterPhoto: boolean;
  feedback: 'satisfied' | 'unsatisfied' | null;
  canGiveFeedback: boolean;
  steps: Array<{ status: TrackingView['status']; at: string }>;
  messages: Array<{ text: string; at: string }>;
}

/** null = link invalid sau sesizare inexistentă. */
export async function getTracking(token: string): Promise<TrackingView | null> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const res = await fetch(apiUrl(`/public/track/${token}`), { cache: 'no-store' });
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) throw new Error(`API /public/track: ${res.status}`);
  return (await res.json()) as TrackingView;
}
