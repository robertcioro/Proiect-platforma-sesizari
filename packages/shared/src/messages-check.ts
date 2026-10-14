/**
 * Verificări pentru fișierele de traduceri, folosite în testele aplicațiilor:
 * - niciun text gol;
 * - diacritice românești corecte: ș/ț cu virgulă (U+0219, U+021B), nu cu sedilă (ş/ţ).
 * Întoarce lista problemelor găsite (goală = totul e în regulă).
 */
export function checkMessages(messages: Record<string, unknown>, prefix = ''): string[] {
  const problems: string[] = [];
  for (const [key, value] of Object.entries(messages)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') {
      if (value.trim() === '') problems.push(`${path}: text gol`);
      if (/[şţŞŢ]/.test(value)) problems.push(`${path}: ş/ţ cu sedilă (folosește ș/ț cu virgulă)`);
    } else if (value && typeof value === 'object') {
      problems.push(...checkMessages(value as Record<string, unknown>, path));
    } else {
      problems.push(`${path}: valoare invalidă`);
    }
  }
  return problems;
}
