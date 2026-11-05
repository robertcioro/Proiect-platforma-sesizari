import 'server-only';
import { cookies } from 'next/headers';
import type { TrackingView } from './api.server';

/*
 * Contul de cetățean, citit de serverul paginii: trimite mai departe doar cookie-ul contului
 * („csid”), nimic altceva. Fără cookie nu se face nicio cerere.
 */

export const CITIZEN_COOKIE = 'csid';

function apiUrl(path: string) {
  return `${process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:3001'}${path}`;
}

async function citizenFetch<T>(path: string): Promise<T | null> {
  const token = (await cookies()).get(CITIZEN_COOKIE)?.value;
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const res = await fetch(apiUrl(path), {
    cache: 'no-store',
    headers: { Cookie: `${CITIZEN_COOKIE}=${token}` },
  });
  if (res.status === 401) return null;
  if (!res.ok) throw new Error(`API ${path}: ${res.status}`);
  return (await res.json()) as T;
}

export interface CitizenMe {
  name: string;
  email: string;
  createdAt: string;
}

export interface CitizenHistoryItem {
  role: 'reporter' | 'supporter';
  institution: { slug: string; name: string };
  code: string;
  registration: string | null;
  category: string;
  title: string | null;
  address: string | null;
  status: TrackingView['status'];
  createdAt: string;
  dueAt: string;
  trackingToken: string;
  points: number;
  pending: boolean;
}

export type LevelKey = 'spotter' | 'explorer' | 'fixer' | 'gameChanger' | 'localHero';
export type BadgeKey =
  'firstResolved' | 'fiveResolved' | 'steady' | 'goodNeighbour' | 'checker' | 'noBorders';

export interface CitizenProgress {
  points: number;
  level: {
    number: number;
    key: LevelKey;
    emoji: string;
    min: number;
    next: { key: LevelKey; emoji: string; min: number } | null;
    progress: number;
  };
  stats: {
    reported: number;
    supported: number;
    resolved: number;
    supporters: number;
    institutions: number;
    since: string | null;
  };
  badges: Array<{ key: BadgeKey; emoji: string; earned: boolean }>;
  topInstitution: string | null;
}

/** null = nu e în cont (sau sesiunea a expirat). */
export const getCitizenMe = () => citizenFetch<CitizenMe>('/citizen/me');
export const getCitizenHistory = () => citizenFetch<CitizenHistoryItem[]>('/citizen/history');
export const getCitizenProgress = () => citizenFetch<CitizenProgress>('/citizen/progress');
