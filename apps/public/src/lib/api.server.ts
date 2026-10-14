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
