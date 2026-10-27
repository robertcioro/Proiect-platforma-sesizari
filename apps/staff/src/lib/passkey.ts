'use client';

import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
} from '@simplewebauthn/browser';

/*
 * Cheile de securitate (passkeys) în browser: amprenta, Face ID, Windows Hello sau o cheie fizică.
 * Browserul semnează provocarea primită de la server; serverul verifică semnătura.
 */

export const passkeysSupported = () => browserSupportsWebAuthn();

export class PasskeyError extends Error {
  constructor(readonly key: 'cancelled' | 'failed' | 'unsupported') {
    super(key);
  }
}

async function postJson(path: string, body?: unknown): Promise<Response> {
  return fetch(`/api${path}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/** Folosește o cheie (la intrare sau la reconfirmare). `base` = '/auth/2fa/passkey' sau '/auth/reauth/passkey'. */
export async function signWithPasskey(base: string): Promise<Response> {
  if (!passkeysSupported()) throw new PasskeyError('unsupported');
  const options = await postJson(`${base}/options`);
  // Ex. contul nu are chei (no_passkey): răspunsul ajunge la apelant, cu codul lui.
  if (!options.ok) return options;
  let response;
  try {
    response = await startAuthentication({ optionsJSON: await options.json() });
  } catch {
    // Persoana a închis fereastra sistemului sau a expirat timpul.
    throw new PasskeyError('cancelled');
  }
  return postJson(base, { response });
}

/** Adaugă o cheie nouă contului. */
export async function addPasskey(
  name: string,
  fetcher: (input: string, init?: RequestInit) => Promise<Response>,
): Promise<Response> {
  if (!passkeysSupported()) throw new PasskeyError('unsupported');
  const json = { 'Content-Type': 'application/json' };
  const options = await fetcher('/api/auth/passkeys/options', { method: 'POST', headers: json });
  if (!options.ok) throw new PasskeyError('failed');
  let response;
  try {
    response = await startRegistration({ optionsJSON: await options.json() });
  } catch {
    throw new PasskeyError('cancelled');
  }
  return fetcher('/api/auth/passkeys', {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ name, response }),
  });
}
