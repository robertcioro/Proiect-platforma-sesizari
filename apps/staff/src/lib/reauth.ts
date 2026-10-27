'use client';

/*
 * Acțiunile periculoase (ex. lansarea unei instituții, ștergerea datelor unui cetățean) cer ca
 * identitatea să fi fost confirmată în ultimele 5 minute. Când API-ul răspunde „reauth_required”,
 * se deschide fereastra de confirmare (ReauthDialog, montată în cadrul panoului); după confirmare,
 * cererea se trimite automat încă o dată, iar utilizatorul nu pierde ce a completat.
 */

export type ReauthMethod = 'totp' | 'passkey';
type Handler = (methods: ReauthMethod[]) => Promise<boolean>;

let handler: Handler | null = null;

/** Folosit doar de ReauthDialog: înregistrează fereastra care cere confirmarea. */
export function setReauthHandler(h: Handler | null) {
  handler = h;
}

/** fetch() către /api, cu reconfirmarea identității (o singură dată) când e cerută. */
export async function apiFetch(input: string, init?: RequestInit): Promise<Response> {
  const send = () => fetch(input, { credentials: 'same-origin', ...init });
  const res = await send();
  if (res.status !== 403 || !handler) return res;
  const body = (await res
    .clone()
    .json()
    .catch(() => ({}))) as { code?: string; methods?: ReauthMethod[] };
  if (body.code !== 'reauth_required') return res;
  const confirmed = await handler(body.methods ?? ['totp']);
  return confirmed ? send() : res;
}
