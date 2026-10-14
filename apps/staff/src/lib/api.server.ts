import 'server-only';
import { cookies } from 'next/headers';
import { apiInternalUrl } from './config';

export interface Me {
  id: string;
  name: string;
  email: string;
  role: 'operator' | 'field_worker' | 'admin' | 'super_admin';
  institution: { id: string; name: string; slug: string };
}

export interface Department {
  id: string;
  name: string;
  email: string | null;
}

/** Cerere de pe server către API, cu cookie-ul de sesiune al utilizatorului. null = neautentificat. */
async function apiGet<T>(path: string): Promise<T | null> {
  const sid = (await cookies()).get('sid')?.value;
  if (!sid) return null;
  const res = await fetch(`${apiInternalUrl()}${path}`, {
    headers: { Cookie: `sid=${sid}` },
    cache: 'no-store',
  });
  if (res.status === 401) return null;
  if (!res.ok) throw new Error(`API ${path}: ${res.status}`);
  return (await res.json()) as T;
}

export const getMe = () => apiGet<Me>('/auth/me');
export const getDepartments = () => apiGet<Department[]>('/departments');
