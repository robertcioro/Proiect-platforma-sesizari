/*
 * Aspectul ales de persoană (Automat / Luminos / Întunecat), ținut minte într-un cookie mic, fără
 * date personale. Serverul îl citește și pune data-theme pe <html> încă de la prima afișare
 * (fără „clipire”). Lipsă = Automat: urmează setarea dispozitivului.
 */
export const THEME_COOKIE = 'aspect';
export type ThemeChoice = 'auto' | 'light' | 'dark';

export function themeFromCookie(value: string | undefined): ThemeChoice {
  return value === 'light' || value === 'dark' ? value : 'auto';
}

/** Valoarea atributului data-theme (nimic pentru Automat). */
export function themeAttribute(choice: ThemeChoice): 'light' | 'dark' | undefined {
  return choice === 'auto' ? undefined : choice;
}
