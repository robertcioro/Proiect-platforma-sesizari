import { checkBrandColor } from '@sesizo/shared';
import type { MailMessage } from './mailer.js';

// Textele emailurilor către cetățeni. Simple, clare, fără date personale în plus.

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function formatDate(d: Date): string {
  return new Intl.DateTimeFormat('ro-RO', {
    timeZone: 'Europe/Bucharest',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(d);
}

/** Culoarea butonului din emailuri; înlocuită cu culoarea instituției la trimitere. */
export const EMAIL_ACTION_COLOR = '#1f4fd8';

/**
 * Pune culoarea instituției pe butonul emailului (dacă e o culoare validă, cu contrast bun).
 * Se aplică la trimitere (Notifier), pentru toate emailurile instituției.
 */
export function applyEmailColor(message: MailMessage, color: string | undefined): MailMessage {
  if (!color || !checkBrandColor(color).ok) return message;
  return {
    ...message,
    html: message.html.replaceAll(`background:${EMAIL_ACTION_COLOR}`, `background:${color}`),
  };
}

/** Ce mai poate avea un email, pe lângă paragrafe și buton (antet, titlu, pași, mesaj evidențiat). */
interface LayoutExtra {
  /** Banda colorată de sus: de obicei numele instituției și numărul sesizării. */
  header?: { title: string; subtitle?: string };
  /** Titlul mare de la începutul mesajului. */
  heading?: string;
  /** Pașii sesizării desenați în email: câți sunt gata (0–labels.length). */
  steps?: { labels: string[]; done: number };
  /** Un mesaj evidențiat (ex. mesajul primăriei). */
  note?: { label: string; text: string };
  /** Un al doilea link, discret, sub buton (ex. „Nu mai vreau să fiu anunțat”). */
  secondary?: { url: string; label: string };
}

const STEP_DONE = '#0b6b5d';
const STEP_CURRENT = '#b45309';
const STEP_TODO = '#dce3f1';

function layout(
  product: string,
  paragraphs: string[],
  link?: { url: string; label: string },
  extra: LayoutExtra = {},
) {
  const e = escapeHtml;
  const header = extra.header
    ? `<tr><td style="background:${EMAIL_ACTION_COLOR};color:#ffffff;padding:20px 28px;border-radius:18px 18px 0 0">
<div style="font-size:18px;font-weight:bold">${e(extra.header.title)}</div>${
        extra.header.subtitle
          ? `<div style="font-size:14px;opacity:.85;margin-top:2px">${e(extra.header.subtitle)}</div>`
          : ''
      }</td></tr>`
    : '';
  const steps = extra.steps
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 18px"><tr>${extra.steps.labels
        .map((label, i) => {
          const color =
            i < extra.steps!.done ? STEP_DONE : i === extra.steps!.done ? STEP_CURRENT : STEP_TODO;
          const text =
            i < extra.steps!.done ? '#0b4f44' : i === extra.steps!.done ? '#7a4a00' : '#475467';
          return `<td style="padding:0 3px;text-align:center;font-size:12px;font-weight:bold;color:${text}"><div style="height:6px;border-radius:6px;background:${color};margin-bottom:6px"></div>${e(label)}</td>`;
        })
        .join('')}</tr></table>`
    : '';
  const note = extra.note
    ? `<div style="background:#f2f4f7;border-radius:14px;padding:14px 16px;margin:0 0 16px"><div style="font-size:13px;font-weight:bold;color:#475467">${e(extra.note.label)}</div><div style="margin-top:4px">${e(extra.note.text).replace(/\n/g, '<br>')}</div></div>`
    : '';
  const html = `<!doctype html><html lang="ro"><body style="margin:0;background:#eef1f7;font-family:Arial,sans-serif;color:#12202f;line-height:1.5">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef1f7;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:18px">
${header}
<tr><td style="padding:24px 28px">
${extra.heading ? `<h1 style="margin:0 0 12px;font-size:22px;line-height:1.25">${e(extra.heading)}</h1>` : ''}
${steps}
${paragraphs.map((p) => `<p style="margin:0 0 14px">${e(p).replace(/\n/g, '<br>')}</p>`).join('\n')}
${note}
${link ? `<p style="margin:8px 0 4px"><a href="${e(link.url)}" style="display:inline-block;background:${EMAIL_ACTION_COLOR};color:#ffffff;padding:14px 24px;border-radius:999px;text-decoration:none;font-weight:bold">${e(link.label)}</a></p>` : ''}
${extra.secondary ? `<p style="margin:16px 0 0;font-size:14px"><a href="${e(extra.secondary.url)}" style="color:#475467">${e(extra.secondary.label)}</a></p>` : ''}
</td></tr></table>
<p style="color:#4a5a6b;font-size:13px;max-width:560px;margin:16px auto 0;text-align:center">${e(product)} – mesaj trimis automat. Nu răspunde la acest email.</p>
</td></tr></table>
</body></html>`;
  const text = [
    ...(extra.heading ? [extra.heading] : []),
    ...(extra.steps
      ? [
          `Pașii: ${extra.steps.labels
            .map((l, i) => (i < extra.steps!.done ? `${l} ✓` : l))
            .join(' · ')}`,
        ]
      : []),
    ...paragraphs,
    ...(extra.note ? [`${extra.note.label}:\n${extra.note.text}`] : []),
    ...(link ? [`${link.label}: ${link.url}`] : []),
    ...(extra.secondary ? [`${extra.secondary.label}: ${extra.secondary.url}`] : []),
    '',
    `${product} – mesaj trimis automat.`,
  ].join('\n\n');
  return { html, text };
}

export function reportReceivedMessage(p: {
  to: string;
  code: string;
  institution: string;
  product: string;
  trackingUrl: string;
  legalDeadline: Date;
  /** Numărul de înregistrare oficial, ex. „Nr. 12345 / 21.10.2026” (null: instituția nu-l dă automat). */
  registration: string | null;
}): MailMessage {
  return {
    to: p.to,
    subject: `Sesizarea ${p.code} a fost primită`,
    ...layout(
      p.product,
      [
        'Bună ziua,',
        `Sesizarea ta către ${p.institution} a fost primită și are numărul ${p.code}.`,
        ...(p.registration ? [`Numărul de înregistrare: ${p.registration}.`] : []),
        `Un operator o va verifica în cel mai scurt timp. Termenul legal de răspuns este ${formatDate(p.legalDeadline)}.`,
        'Te anunțăm pe email la fiecare pas. Poți vedea oricând stadiul sesizării:',
      ],
      { url: p.trackingUrl, label: 'Urmărește sesizarea' },
      {
        header: { title: p.institution, subtitle: `Sesizarea ${p.code}` },
        heading: 'Mulțumim! Sesizarea a fost primită',
        steps: { labels: ['Primită', 'Validată', 'În lucru', 'Rezolvată'], done: 1 },
      },
    ),
  };
}

/** După trimiterea fără cod: un singur email, cu butonul de confirmare (72 de ore). */
export function reportConfirmMessage(p: {
  to: string;
  code: string;
  institution: string;
  product: string;
  confirmUrl: string;
  hours: number;
}): MailMessage {
  return {
    to: p.to,
    subject: `Confirmă sesizarea ${p.code}`,
    ...layout(
      p.product,
      [
        'Bună ziua,',
        `Ai trimis o sesizare către ${p.institution} (numărul ${p.code}).`,
        'Apasă butonul de mai jos ca să confirmi că adresa de email este a ta. Abia apoi sesizarea primește număr de înregistrare și pornește termenul legal de răspuns.',
        `Dacă nu confirmi în ${p.hours} de ore, sesizarea se anulează. Dacă nu tu ai trimis-o, ignoră acest mesaj.`,
      ],
      { url: p.confirmUrl, label: 'Confirmă sesizarea' },
      {
        header: { title: p.institution, subtitle: `Sesizarea ${p.code}` },
        heading: 'Mai ai un singur pas',
      },
    ),
  };
}

/** „Mă afectează și pe mine” fără cod: susținerea se numără după clicul de confirmare. */
export function supportConfirmMessage(p: {
  to: string;
  code: string;
  title: string;
  institution: string;
  product: string;
  confirmUrl: string;
  hours: number;
}): MailMessage {
  return {
    to: p.to,
    subject: `Confirmă susținerea sesizării ${p.code}`,
    ...layout(
      p.product,
      [
        'Bună ziua,',
        `Ai spus că problema „${p.title}” (sesizarea ${p.code} către ${p.institution}) te afectează și pe tine.`,
        `Apasă butonul de mai jos ca să confirmi. Linkul funcționează ${p.hours} de ore. Dacă nu tu ai cerut asta, ignoră acest mesaj.`,
      ],
      { url: p.confirmUrl, label: 'Confirmă susținerea' },
    ),
  };
}

export function trackingLinkMessage(p: {
  to: string;
  code: string;
  product: string;
  trackingUrl: string;
}): MailMessage {
  return {
    to: p.to,
    subject: `Linkul pentru sesizarea ${p.code}`,
    ...layout(p.product, ['Bună ziua,', `Ai cerut linkul pentru urmărirea sesizării ${p.code}:`], {
      url: p.trackingUrl,
      label: 'Urmărește sesizarea',
    }),
  };
}

export function myReportsLinkMessage(p: {
  to: string;
  institution: string;
  product: string;
  url: string;
  hours: number;
}): MailMessage {
  return {
    to: p.to,
    subject: `Sesizările tale către ${p.institution}`,
    ...layout(
      p.product,
      [
        'Bună ziua,',
        `Ai cerut lista sesizărilor tale către ${p.institution}. Linkul de mai jos funcționează ${p.hours} de ore.`,
        'Dacă nu tu ai cerut lista, poți ignora acest mesaj.',
      ],
      { url: p.url, label: 'Vezi sesizările mele' },
    ),
  };
}

export function supportConfirmedMessage(p: {
  to: string;
  code: string;
  title: string;
  institution: string;
  product: string;
  trackingUrl: string;
}): MailMessage {
  return {
    to: p.to,
    subject: `Ai susținut sesizarea ${p.code}`,
    ...layout(
      p.product,
      [
        'Bună ziua,',
        `Mulțumim! Ai confirmat că problema „${p.title}” (sesizarea ${p.code} către ${p.institution}) te afectează și pe tine.`,
        'Te anunțăm pe email când se schimbă stadiul ei. Poți vedea oricând ce s-a întâmplat:',
      ],
      { url: p.trackingUrl, label: 'Urmărește sesizarea' },
    ),
  };
}

export function reportMergedMessage(p: {
  to: string;
  duplicateCode: string;
  mainCode: string;
  institution: string;
  product: string;
  trackingUrl: string;
}): MailMessage {
  return {
    to: p.to,
    subject: `Sesizarea ${p.duplicateCode} a fost unită cu ${p.mainCode}`,
    ...layout(
      p.product,
      [
        'Bună ziua,',
        `Problema din sesizarea ${p.duplicateCode} fusese deja semnalată la ${p.institution} prin sesizarea ${p.mainCode}.`,
        `Am unit cele două sesizări, ca primăria să o rezolve o singură dată. De acum te anunțăm pe email ce se întâmplă cu sesizarea ${p.mainCode}:`,
      ],
      { url: p.trackingUrl, label: 'Urmărește sesizarea' },
    ),
  };
}

export type StatusEmailKind =
  'validated' | 'assigned' | 'in_progress' | 'resolved' | 'rejected' | 'redirected';

export function statusChangedMessage(p: {
  to: string;
  kind: StatusEmailKind;
  code: string;
  institution: string;
  product: string;
  trackingUrl: string;
  department: string | null;
  redirectedTo: string | null;
  publicNote: string | null;
  /** Mesaj pentru un susținător (nu pentru autorul sesizării). */
  supporter?: boolean;
}): MailMessage {
  const lines: Record<StatusEmailKind, { subject: string; body: string }> = {
    validated: {
      subject: `Sesizarea ${p.code} a fost validată`,
      body: `Sesizarea ta a fost verificată și validată de ${p.institution}.`,
    },
    assigned: {
      subject: `Sesizarea ${p.code} a fost preluată`,
      body: p.department
        ? `Sesizarea ta a fost validată și trimisă la ${p.department}.`
        : 'Sesizarea ta a fost validată și trimisă la serviciul responsabil.',
    },
    in_progress: {
      subject: `Se lucrează la sesizarea ${p.code}`,
      body: 'Echipa responsabilă lucrează la remedierea problemei.',
    },
    resolved: {
      subject: `Sesizarea ${p.code} a fost rezolvată`,
      body: `${p.institution} a marcat problema ca rezolvată.`,
    },
    rejected: {
      subject: `Răspuns la sesizarea ${p.code}`,
      body: `${p.institution} nu poate da curs sesizării.`,
    },
    redirected: {
      subject: `Sesizarea ${p.code} a fost trimisă către ${p.redirectedTo ?? 'instituția responsabilă'}`,
      body: `Problema nu este în competența ${p.institution}. Sesizarea a fost trimisă către ${p.redirectedTo ?? 'instituția responsabilă'}.`,
    },
  };
  const { subject, body } = lines[p.kind];
  // Pașii desenați în email (doar pe drumul obișnuit, nu la respingere sau redirecționare).
  const done: Partial<Record<StatusEmailKind, number>> = {
    validated: 2,
    assigned: 2,
    in_progress: 2,
    resolved: 4,
  };
  const heading: Record<StatusEmailKind, string> = {
    validated: 'Sesizarea ta a fost validată',
    assigned: 'Sesizarea ta a fost preluată',
    in_progress: 'Echipa lucrează la sesizarea ta',
    resolved: 'Problema a fost rezolvată',
    rejected: 'Răspuns la sesizarea ta',
    redirected: 'Sesizarea a fost trimisă mai departe',
  };
  return {
    to: p.to,
    subject,
    ...layout(
      p.product,
      [
        'Bună ziua,',
        ...(p.supporter ? [`Primești acest mesaj pentru că ai susținut sesizarea ${p.code}.`] : []),
        body,
      ],
      { url: p.trackingUrl, label: 'Vezi sesizarea' },
      {
        header: { title: p.institution, subtitle: `Sesizarea ${p.code}` },
        heading: heading[p.kind],
        ...(done[p.kind] !== undefined
          ? {
              steps: {
                labels: ['Primită', 'Validată', 'În lucru', 'Rezolvată'],
                done: done[p.kind]!,
              },
            }
          : {}),
        ...(p.publicNote ? { note: { label: 'Mesajul primăriei', text: p.publicNote } } : {}),
      },
    ),
  };
}

// ---------- Emailuri către personal (termene) ----------

export interface DeadlineItem {
  code: string;
  title: string;
  category: string;
  dueAt: Date;
  url: string;
}

function formatDateTime(d: Date): string {
  return new Intl.DateTimeFormat('ro-RO', {
    timeZone: 'Europe/Bucharest',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

export function deadlineAlertMessage(p: {
  to: string;
  kind: 'due_soon' | 'overdue';
  item: DeadlineItem;
  product: string;
}): MailMessage {
  const { item } = p;
  const soon = p.kind === 'due_soon';
  return {
    to: p.to,
    subject: soon
      ? `Termen aproape: sesizarea ${item.code} (${formatDateTime(item.dueAt)})`
      : `! Termen depășit: sesizarea ${item.code}`,
    ...layout(
      p.product,
      [
        soon
          ? `Sesizarea ${item.code} – „${item.title}” (${item.category}) are termenul ${formatDateTime(item.dueAt)}.`
          : `Termenul sesizării ${item.code} – „${item.title}” (${item.category}) a fost depășit (${formatDateTime(item.dueAt)}).`,
        soon
          ? 'Te rugăm să o rezolvi sau să actualizezi statusul până atunci.'
          : 'Te rugăm să o tratezi cu prioritate și să actualizezi statusul.',
      ],
      { url: item.url, label: 'Deschide sesizarea' },
    ),
  };
}

export function dailyDigestMessage(p: {
  to: string;
  institution: string;
  items: DeadlineItem[];
  total: number;
  product: string;
  panelUrl: string;
}): MailMessage {
  const lines = p.items.map(
    (i) => `• ${i.code} – ${i.title} (${i.category}), termen ${formatDateTime(i.dueAt)}`,
  );
  return {
    to: p.to,
    subject: `Rezumat zilnic: ${p.total} ${p.total === 1 ? 'sesizare' : 'sesizări'} cu termen depășit`,
    ...layout(
      p.product,
      [
        `Situația la ${p.institution}: ${p.total} ${p.total === 1 ? 'sesizare are' : 'sesizări au'} termenul depășit.`,
        lines.join('\n'),
        ...(p.total > p.items.length ? [`…și încă ${p.total - p.items.length}.`] : []),
      ],
      { url: p.panelUrl, label: 'Vezi lista în panou' },
    ),
  };
}

export function citizenUnsatisfiedMessage(p: {
  to: string;
  code: string;
  title: string;
  comment: string | null;
  url: string;
  product: string;
}): MailMessage {
  return {
    to: p.to,
    subject: `Sesizarea ${p.code} a fost redeschisă de cetățean`,
    ...layout(
      p.product,
      [
        `Cetățeanul nu este mulțumit de rezolvarea sesizării ${p.code} – „${p.title}”. Sesizarea a fost redeschisă.`,
        ...(p.comment ? [`Comentariul cetățeanului:\n${p.comment}`] : []),
      ],
      { url: p.url, label: 'Deschide sesizarea' },
    ),
  };
}

/** Cetățeanul a adăugat un detaliu (text și/sau poză) la o sesizare deschisă. */
export function citizenDetailMessage(p: {
  to: string;
  code: string;
  title: string;
  text: string | null;
  withPhoto: boolean;
  url: string;
  product: string;
}): MailMessage {
  return {
    to: p.to,
    subject: `Detaliu nou de la cetățean la sesizarea ${p.code}`,
    ...layout(
      p.product,
      [
        `Cetățeanul a adăugat ${p.withPhoto ? (p.text ? 'un text și o poză' : 'o poză') : 'un text'} la sesizarea ${p.code} – „${p.title}”.`,
        ...(p.text ? [`Textul cetățeanului:\n${p.text}`] : []),
      ],
      { url: p.url, label: 'Deschide sesizarea' },
    ),
  };
}

export function invitationMessage(p: {
  to: string;
  name: string;
  institution: string;
  url: string;
  product: string;
}): MailMessage {
  return {
    to: p.to,
    subject: `Invitație: cont în ${p.product} pentru ${p.institution}`,
    ...layout(
      p.product,
      [
        `Bună ziua, ${p.name},`,
        `Ți-a fost creat un cont în ${p.product} pentru ${p.institution}.`,
        'Apasă pe butonul de mai jos ca să îți alegi parola. Linkul este valabil 7 zile. La prima autentificare vei activa și autentificarea în doi pași, cu o aplicație de pe telefon.',
      ],
      { url: p.url, label: 'Alege parola' },
    ),
  };
}

export function twoFactorResetMessage(p: {
  to: string;
  name: string;
  product: string;
  loginUrl: string;
}): MailMessage {
  return {
    to: p.to,
    subject: `Autentificarea în doi pași a fost resetată`,
    ...layout(
      p.product,
      [
        `Bună ziua, ${p.name},`,
        'Un administrator a resetat autentificarea în doi pași a contului tău. La următoarea autentificare vei scana un cod QR nou cu aplicația de pe telefon.',
        'Dacă nu ai cerut tu această resetare, anunță imediat administratorul.',
      ],
      { url: p.loginUrl, label: 'Autentifică-te' },
    ),
  };
}

export function passwordResetMessage(p: {
  to: string;
  name: string;
  url: string;
  product: string;
}): MailMessage {
  return {
    to: p.to,
    subject: `Parolă nouă în ${p.product}`,
    ...layout(
      p.product,
      [
        `Bună ziua, ${p.name},`,
        'Ai cerut o parolă nouă. Apasă pe butonul de mai jos ca să o alegi. Linkul este valabil o oră și se poate folosi o singură dată.',
        'Dacă nu ai cerut tu, ignoră acest mesaj: parola ta rămâne aceeași.',
      ],
      { url: p.url, label: 'Alege parola nouă' },
    ),
  };
}

export function passwordChangedMessage(p: {
  to: string;
  name: string;
  product: string;
}): MailMessage {
  return {
    to: p.to,
    subject: `Parola contului tău din ${p.product} a fost schimbată`,
    ...layout(p.product, [
      `Bună ziua, ${p.name},`,
      'Parola contului tău tocmai a fost schimbată. Din motive de siguranță, celelalte sesiuni deschise au fost închise.',
      'Dacă nu ai fost tu, anunță imediat administratorul instituției.',
    ]),
  };
}

/** Schimbarea emailului: linkul de confirmare, trimis pe adresa NOUĂ. */
export function emailChangeConfirmMessage(p: {
  to: string;
  name: string;
  url: string;
  product: string;
}): MailMessage {
  return {
    to: p.to,
    subject: `Confirmă adresa nouă de email în ${p.product}`,
    ...layout(
      p.product,
      [
        `Bună ziua, ${p.name},`,
        'Ai cerut ca această adresă să devină emailul contului tău. Apasă pe butonul de mai jos ca să confirmi. Linkul este valabil 24 de ore și se poate folosi o singură dată.',
        'Până la confirmare, contul folosește în continuare adresa veche. Dacă nu ai cerut tu, ignoră acest mesaj.',
      ],
      { url: p.url, label: 'Confirmă adresa nouă' },
    ),
  };
}

/** Schimbarea emailului: anunțul trimis pe adresa VECHE, după confirmare. */
export function emailChangedMessage(p: {
  to: string;
  name: string;
  newEmail: string;
  product: string;
}): MailMessage {
  return {
    to: p.to,
    subject: `Emailul contului tău din ${p.product} a fost schimbat`,
    ...layout(p.product, [
      `Bună ziua, ${p.name},`,
      `Emailul contului tău a fost schimbat în ${p.newEmail}. De acum, pentru intrare și pentru parolă se folosește adresa nouă. Din motive de siguranță, celelalte sesiuni deschise au fost închise.`,
      'Dacă nu ai fost tu, anunță imediat administratorul instituției.',
    ]),
  };
}

/** Un email simplu din paragrafe deja scrise (ex. raportul de luni al platformei). */
export function simpleMessage(p: {
  to: string;
  subject: string;
  paragraphs: string[];
  product: string;
  link?: { url: string; label: string };
}): MailMessage {
  return { to: p.to, subject: p.subject, ...layout(p.product, p.paragraphs, p.link) };
}

// ---------- Contul de cetățean ----------

/** Confirmarea contului nou (24 de ore). */
export function citizenVerifyMessage(p: {
  to: string;
  name: string;
  url: string;
  product: string;
}): MailMessage {
  return {
    to: p.to,
    subject: `Confirmă contul tău din ${p.product}`,
    ...layout(
      p.product,
      [
        `Bună, ${p.name},`,
        'Mulțumim că ți-ai făcut cont. Apasă pe butonul de mai jos ca să confirmi adresa de email. Linkul este valabil 24 de ore.',
        'După confirmare, în cont apar și sesizările trimise înainte de pe această adresă.',
        'Dacă nu ai cerut tu, ignoră acest mesaj: contul nu se activează.',
      ],
      { url: p.url, label: 'Confirmă contul' },
    ),
  };
}

/** Cineva a încercat să facă un cont cu o adresă care are deja cont (fără să dezvăluim asta pe pagină). */
export function citizenAlreadyRegisteredMessage(p: {
  to: string;
  name: string;
  loginUrl: string;
  product: string;
}): MailMessage {
  return {
    to: p.to,
    subject: `Ai deja un cont în ${p.product}`,
    ...layout(
      p.product,
      [
        `Bună, ${p.name},`,
        'Cineva (probabil chiar tu) a încercat să facă un cont nou cu această adresă. Ai deja un cont, deci nu s-a schimbat nimic.',
        'Poți intra cu parola ta sau, dacă ai uitat-o, cu un link primit pe email.',
      ],
      { url: p.loginUrl, label: 'Intră în cont' },
    ),
  };
}

/** Intrarea fără parolă (15 minute, o singură dată). */
export function citizenLoginLinkMessage(p: {
  to: string;
  name: string;
  url: string;
  minutes: number;
  product: string;
}): MailMessage {
  return {
    to: p.to,
    subject: `Linkul tău de intrare în ${p.product}`,
    ...layout(
      p.product,
      [
        `Bună, ${p.name},`,
        `Apasă pe butonul de mai jos ca să intri în cont, fără parolă. Linkul este valabil ${p.minutes} de minute și se poate folosi o singură dată.`,
        'Dacă nu ai cerut tu, ignoră acest mesaj: nimeni nu poate intra fără linkul din emailul tău.',
      ],
      { url: p.url, label: 'Intră în cont' },
    ),
  };
}

/** „Am uitat parola” (o oră, o singură dată). */
export function citizenResetMessage(p: {
  to: string;
  name: string;
  url: string;
  product: string;
}): MailMessage {
  return {
    to: p.to,
    subject: `Parolă nouă pentru contul tău din ${p.product}`,
    ...layout(
      p.product,
      [
        `Bună, ${p.name},`,
        'Ai cerut o parolă nouă. Apasă pe butonul de mai jos ca să o alegi. Linkul este valabil o oră și se poate folosi o singură dată.',
        'Dacă nu ai cerut tu, ignoră acest mesaj: parola ta rămâne aceeași.',
      ],
      { url: p.url, label: 'Alege parola nouă' },
    ),
  };
}

/** Parola contului s-a schimbat (din cont sau din „Am uitat parola”). */
export function citizenPasswordChangedMessage(p: {
  to: string;
  name: string;
  product: string;
}): MailMessage {
  return {
    to: p.to,
    subject: `Parola contului tău din ${p.product} a fost schimbată`,
    ...layout(p.product, [
      `Bună, ${p.name},`,
      'Parola contului tău tocmai a fost schimbată. Din motive de siguranță, celelalte sesiuni deschise au fost închise.',
      'Dacă nu ai fost tu, folosește „Am uitat parola” ca să alegi alta.',
    ]),
  };
}

/** Contul nefolosit de aproape 2 ani: se șterge peste o lună, dacă omul nu intră. */
export function citizenDeletionWarningMessage(p: {
  to: string;
  name: string;
  loginUrl: string;
  deleteOn: Date;
  product: string;
}): MailMessage {
  return {
    to: p.to,
    subject: `Contul tău din ${p.product} va fi șters`,
    ...layout(
      p.product,
      [
        `Bună, ${p.name},`,
        `Nu ai mai intrat în cont de aproape doi ani. Ca să nu păstrăm date de care nu mai ai nevoie, contul va fi șters automat pe ${formatDate(p.deleteOn)}.`,
        'Dacă vrei să-l păstrezi, intră o dată în cont înainte de această dată. Sesizările trimise rămân la primării, ca până acum.',
      ],
      { url: p.loginUrl, label: 'Păstrează contul' },
    ),
  };
}

/** Contul a fost șters (la cererea omului sau după perioada de nefolosire). */
export function citizenAccountDeletedMessage(p: {
  to: string;
  name: string;
  product: string;
}): MailMessage {
  return {
    to: p.to,
    subject: `Contul tău din ${p.product} a fost șters`,
    ...layout(p.product, [
      `Bună, ${p.name},`,
      'Contul tău a fost șters: numele, parola, punctele și legătura cu sesizările nu mai există la noi.',
      'Sesizările trimise rămân la primăriile cărora le-au fost adresate, pentru evidența lor. Poți oricând să-ți faci un cont nou.',
    ]),
  };
}

/** Către adminii instituției: s-au trimis prea multe emailuri într-o oră (posibil abuz sau eroare). */
export function messageLimitAlert(p: {
  to: string;
  name: string;
  limit: number;
  product: string;
}): MailMessage {
  return {
    to: p.to,
    subject: `${p.product}: prea multe emailuri trimise în ultima oră`,
    ...layout(p.product, [
      `Bună ziua, ${p.name},`,
      `Instituția a trimis peste ${p.limit} emailuri către cetățeni în ultima oră. Ca măsură de protecție, celelalte nu mai pleacă până se liniștește ritmul.`,
      'Dacă nu știți de ce, verificați activitatea recentă (programări, sesizări) sau scrieți-ne.',
    ]),
  };
}

// ---------- Programări ----------

/** „luni, 17 noiembrie 2026, ora 09:30” (ora României). */
export function formatAppointmentTime(d: Date): string {
  const day = new Intl.DateTimeFormat('ro-RO', {
    timeZone: 'Europe/Bucharest',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(d);
  const time = new Intl.DateTimeFormat('ro-RO', {
    timeZone: 'Europe/Bucharest',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
  return `${day}, ora ${time}`;
}

/**
 * Ce poate schimba instituția în emailurile către cetățeni: doar formula de adresare și datele de
 * contact (Setări). Restul textului (structura, informațiile legale) rămâne cel din platformă.
 */
export interface MessageCustomization {
  greeting?: string | null;
  contact?: string | null;
}

export interface AppointmentEmailBase extends MessageCustomization {
  to: string;
  name: string;
  institution: string;
  product: string;
  code: string;
  service: string;
  startsAt: Date;
  location: string;
}

function greet(p: MessageCustomization & { name: string }): string {
  return p.greeting?.trim() || `Bună ziua, ${p.name},`;
}
function contactLine(p: MessageCustomization): string[] {
  return p.contact?.trim() ? [`Pentru întrebări: ${p.contact.trim()}`] : [];
}
function appointmentFacts(p: AppointmentEmailBase): string {
  return `${p.service}\n${formatAppointmentTime(p.startsAt)}\n${p.location}`;
}
const header = (p: AppointmentEmailBase) => ({
  title: p.institution,
  subtitle: `Programarea ${p.code}`,
});

/** Imediat după rezervare: butonul „Confirmă programarea” (ora e ținută doar câteva minute). */
export function appointmentConfirmMessage(
  p: AppointmentEmailBase & { confirmUrl: string; minutes: number },
): MailMessage {
  return {
    to: p.to,
    subject: `Confirmă programarea ${p.code}`,
    ...layout(
      p.product,
      [
        greet(p),
        `Ai cerut o programare la ${p.institution}. Apasă butonul de mai jos ca să o confirmi. Îți ținem ora ${p.minutes} de minute; altfel se eliberează pentru altcineva.`,
        'Dacă nu tu ai cerut programarea, ignoră acest mesaj.',
      ],
      { url: p.confirmUrl, label: 'Confirmă programarea' },
      {
        header: header(p),
        heading: 'Mai ai un singur pas',
        note: { label: 'Programarea', text: appointmentFacts(p) },
      },
    ),
  };
}

/** După confirmare (sau după aprobare): toate detaliile, cu fișierul de calendar atașat. */
export function appointmentConfirmedMessage(
  p: AppointmentEmailBase & { bring: string[]; manageUrl: string; ics: string },
): MailMessage {
  return {
    to: p.to,
    subject: `Programarea ${p.code}: ${formatAppointmentTime(p.startsAt)}`,
    ...layout(
      p.product,
      [
        greet(p),
        `Programarea ta la ${p.institution} este confirmată. Te anunțăm din nou cu o zi înainte și cu două ore înainte.`,
        ...(p.bring.length
          ? [`Ce aduci cu tine:\n${p.bring.map((b) => `• ${b}`).join('\n')}`]
          : []),
        'Atașat găsești fișierul de calendar („programare.ics”). Dacă nu mai poți veni, anulează sau mută programarea:',
        ...contactLine(p),
      ],
      { url: p.manageUrl, label: 'Mută sau anulează' },
      {
        header: header(p),
        heading: `Te așteptăm: ${formatAppointmentTime(p.startsAt)}`,
        note: { label: 'Programarea', text: appointmentFacts(p) },
      },
    ),
    attachments: [
      {
        filename: 'programare.ics',
        content: p.ics,
        contentType: 'text/calendar; charset=utf-8; method=PUBLISH',
      },
    ],
  };
}

/** Servicii cu aprobare (ex. audiențe): emailul e confirmat, se așteaptă răspunsul primăriei. */
export function appointmentAwaitingApprovalMessage(
  p: AppointmentEmailBase & { manageUrl: string },
): MailMessage {
  return {
    to: p.to,
    subject: `Cererea de programare ${p.code} a ajuns la ${p.institution}`,
    ...layout(
      p.product,
      [
        greet(p),
        `Cererea ta a ajuns la ${p.institution}. Programările pentru acest serviciu se aprobă de primărie; îți scriem imediat ce primim răspunsul. Până atunci, ora rămâne păstrată pentru tine.`,
        ...contactLine(p),
      ],
      { url: p.manageUrl, label: 'Vezi cererea' },
      {
        header: header(p),
        heading: 'Așteaptă aprobarea primăriei',
        note: { label: 'Cererea', text: appointmentFacts(p) },
      },
    ),
  };
}

/** Reamintirea: cu 24 de ore și cu 2 ore înainte. */
export function appointmentReminderMessage(
  p: AppointmentEmailBase & { hoursBefore: 24 | 2; bring: string[]; manageUrl: string },
): MailMessage {
  // Data exactă (nu „mâine”): reamintirea poate pleca și puțin mai târziu decât fereastra ei.
  const when = formatAppointmentTime(p.startsAt);
  return {
    to: p.to,
    subject: `Reamintire: programarea ta la ${p.institution}, ${when}`,
    ...layout(
      p.product,
      [
        greet(p),
        `Îți amintim că ai programare la ${p.institution}: ${when}${p.hoursBefore === 2 ? ' (în curând)' : ''}.`,
        ...(p.bring.length ? [`Nu uita:\n${p.bring.map((b) => `• ${b}`).join('\n')}`] : []),
        'Dacă nu mai poți veni, anulează programarea, ca ora să rămână liberă pentru altcineva.',
        ...contactLine(p),
      ],
      { url: p.manageUrl, label: 'Mută sau anulează' },
      {
        header: header(p),
        heading: p.hoursBefore === 2 ? `În curând: ${when}` : `Te așteptăm: ${when}`,
        note: { label: 'Programarea', text: appointmentFacts(p) },
      },
    ),
  };
}

/** Anulare (de cetățean sau de primărie, cu motiv), respingere sau mutare de către primărie. */
export function appointmentChangedMessage(
  p: AppointmentEmailBase & {
    change: 'cancelled_by_citizen' | 'cancelled_by_staff' | 'rejected' | 'rescheduled';
    message?: string | null;
    newUrl: string;
    ics?: string;
  },
): MailMessage {
  const texts = {
    cancelled_by_citizen: {
      subject: `Programarea ${p.code} a fost anulată`,
      heading: 'Programarea a fost anulată',
      body: 'Ai anulat programarea. Mulțumim că ai lăsat ora liberă pentru altcineva.',
    },
    cancelled_by_staff: {
      subject: `Programarea ${p.code} a fost anulată de ${p.institution}`,
      heading: 'Primăria a anulat programarea',
      body: `${p.institution} a anulat programarea. Ne pare rău pentru neplăcere; îți poți face oricând o programare nouă.`,
    },
    rejected: {
      subject: `Răspuns la cererea de programare ${p.code}`,
      heading: 'Cererea nu a putut fi aprobată',
      body: `${p.institution} nu a putut aproba cererea de programare.`,
    },
    rescheduled: {
      subject: `Programarea ${p.code} a fost mutată`,
      heading: `Noua oră: ${formatAppointmentTime(p.startsAt)}`,
      body: `Programarea ta la ${p.institution} a fost mutată. Fișierul de calendar atașat actualizează evenimentul.`,
    },
  }[p.change];
  return {
    to: p.to,
    subject: texts.subject,
    ...layout(
      p.product,
      [greet(p), texts.body, ...contactLine(p)],
      {
        url: p.newUrl,
        label: p.change === 'rescheduled' ? 'Mută sau anulează' : 'Fă o programare nouă',
      },
      {
        header: header(p),
        heading: texts.heading,
        ...(p.message
          ? { note: { label: 'Mesajul primăriei', text: p.message } }
          : { note: { label: 'Programarea', text: appointmentFacts(p) } }),
      },
    ),
    ...(p.ics
      ? {
          attachments: [
            {
              filename: 'programare.ics',
              content: p.ics,
              contentType: `text/calendar; charset=utf-8; method=${p.change === 'rescheduled' ? 'PUBLISH' : 'CANCEL'}`,
            },
          ],
        }
      : {}),
  };
}

// ---------- Lista de așteptare ----------

export interface WaitlistEmailBase {
  to: string;
  institution: string;
  product: string;
  service: string;
}

/** După înscriere: confirmarea (ca nimeni să nu poată înscrie adresa altcuiva). */
export function waitlistConfirmMessage(
  p: WaitlistEmailBase & {
    confirmUrl: string;
    leaveUrl: string;
    firstFreeAt: Date | null;
    days: number;
  },
): MailMessage {
  return {
    to: p.to,
    subject: `Confirmă: te anunțăm dacă se eliberează o oră la ${p.institution}`,
    ...layout(
      p.product,
      [
        'Bună ziua,',
        p.firstFreeAt
          ? `Ai cerut să te anunțăm dacă se eliberează o oră mai devreme de ${formatAppointmentTime(p.firstFreeAt)} pentru „${p.service}”.`
          : `Ai cerut să te anunțăm dacă se eliberează o oră pentru „${p.service}”.`,
        `Apasă butonul ca să confirmi. Îți scriem o singură dată, în următoarele ${p.days} de zile; ora o primește cine se programează primul.`,
        'Dacă nu tu ai cerut, ignoră acest mesaj: fără confirmare nu primești nimic.',
      ],
      { url: p.confirmUrl, label: 'Confirmă' },
      {
        header: { title: p.institution, subtitle: p.service },
        heading: 'Anunță-mă când se eliberează o oră',
        secondary: { url: p.leaveUrl, label: 'Nu mai vreau să fiu anunțat' },
      },
    ),
  };
}

/** S-a eliberat o oră mai devreme: un singur email, cu linkul spre pagina de programare. */
export function waitlistOpenMessage(
  p: WaitlistEmailBase & { startsAt: Date; bookUrl: string },
): MailMessage {
  const when = formatAppointmentTime(p.startsAt);
  return {
    to: p.to,
    subject: `S-a eliberat o oră la ${p.institution}: ${when}`,
    ...layout(
      p.product,
      [
        'Bună ziua,',
        `S-a eliberat o oră pentru „${p.service}”: ${when}. Ora o primește cine se programează primul, așa că grăbește-te dacă o vrei.`,
        'Acesta este singurul mesaj pe care ți-l trimitem. Dacă ora a fost deja luată, te poți înscrie din nou pe pagina de programare.',
      ],
      { url: p.bookUrl, label: 'Programează-te' },
      { header: { title: p.institution, subtitle: p.service }, heading: `Oră liberă: ${when}` },
    ),
  };
}

// ---------- Harta orașului: „Anunță-mă” ----------

/** După abonare: confirmarea (ca nimeni să nu poată abona adresa altcuiva). */
export function cityConfirmMessage(p: {
  to: string;
  institution: string;
  product: string;
  area: string;
  kinds: string;
  confirmUrl: string;
  leaveUrl: string;
}): MailMessage {
  return {
    to: p.to,
    subject: `Confirmă: anunțuri de la ${p.institution} pentru zona ta`,
    ...layout(
      p.product,
      [
        'Bună ziua,',
        `Ai cerut să te anunțăm când apare pe harta orașului ceva în zona aleasă (${p.area}): ${p.kinds}.`,
        'Apasă butonul ca să confirmi. Îți scriem când apare ceva nou și când se încheie. Abonarea ține un an.',
        'Dacă nu tu ai cerut, ignoră acest mesaj: fără confirmare nu primești nimic.',
      ],
      { url: p.confirmUrl, label: 'Confirmă' },
      {
        header: { title: p.institution, subtitle: 'Harta orașului' },
        heading: 'Anunță-mă pentru zona mea',
        secondary: { url: p.leaveUrl, label: 'Nu mai vreau aceste emailuri' },
      },
    ),
  };
}

/** Ceva nou (sau încheiat) în zona abonată. */
export function cityUpdateMessage(p: {
  to: string;
  institution: string;
  product: string;
  event: 'new' | 'done';
  kind: string;
  title: string;
  description: string | null;
  address: string | null;
  period: string;
  itemUrl: string;
  leaveUrl: string;
}): MailMessage {
  const done = p.event === 'done';
  return {
    to: p.to,
    subject: done ? `S-a încheiat: ${p.title}` : `${p.kind} în zona ta: ${p.title}`,
    ...layout(
      p.product,
      [
        'Bună ziua,',
        done
          ? `${p.institution} anunță că s-a încheiat: „${p.title}”.`
          : `${p.institution} a pus pe harta orașului, în zona ta: „${p.title}”.`,
        ...(p.description && !done ? [p.description] : []),
      ],
      { url: p.itemUrl, label: 'Vezi pe hartă' },
      {
        header: { title: p.institution, subtitle: 'Harta orașului' },
        heading: done ? `Încheiat: ${p.title}` : `${p.kind}: ${p.title}`,
        note: { label: 'Unde și când', text: `${p.address ?? '—'}\n${p.period}` },
        secondary: { url: p.leaveUrl, label: 'Nu mai vreau aceste emailuri' },
      },
    ),
  };
}
