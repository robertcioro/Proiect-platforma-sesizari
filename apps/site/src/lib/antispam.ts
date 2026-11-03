'use client';

/*
 * Verificarea anti-spam (ALTCHA) în browser: un mic calcul (~1 s) făcut în fundal,
 * cât vizitatorul completează formularul. Nu cere nimic de la el și nu folosește servicii externe.
 */
import { solveChallenge, type Challenge } from 'altcha-lib';
import { deriveKey } from 'altcha-lib/algorithms/web/pbkdf2';

// Provocarea expiră pe server după 20 de minute; o reînnoim înainte.
const MAX_AGE_MS = 15 * 60_000;

let cached: { payload: Promise<string>; at: number } | null = null;

async function fetchAndSolve(): Promise<string> {
  const res = await fetch('/api/public/challenge', { cache: 'no-store' });
  if (!res.ok) throw new Error('challenge');
  const challenge = (await res.json()) as Challenge;
  const solution = await solveChallenge({ challenge, deriveKey });
  if (!solution) throw new Error('solve');
  return btoa(JSON.stringify({ challenge, solution }));
}

/** Pornește calculul în fundal (de apelat la deschiderea formularului). */
export function prepareAntispam(): void {
  if (!cached || Date.now() - cached.at > MAX_AGE_MS) {
    const payload = fetchAndSolve();
    payload.catch(() => {
      cached = null;
    });
    cached = { payload, at: Date.now() };
  }
}

/** Rezultatul verificării, de trimis la server. Fiecare rezultat se folosește o singură dată. */
export async function takeAntispam(): Promise<string> {
  prepareAntispam();
  const payload = await cached!.payload;
  cached = null;
  // Pregătim deja următorul (ex. „Retrimite codul”).
  prepareAntispam();
  return payload;
}
