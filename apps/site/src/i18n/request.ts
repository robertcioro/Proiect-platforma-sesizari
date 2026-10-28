import { getRequestConfig } from 'next-intl/server';

// Deocamdată doar română. Structura permite adăugarea altor limbi (messages/<limba>.json).
export const DEFAULT_LOCALE = 'ro';

export default getRequestConfig(async () => ({
  locale: DEFAULT_LOCALE,
  timeZone: 'Europe/Bucharest',
  messages: (await import(`../../messages/${DEFAULT_LOCALE}.json`)).default,
}));
