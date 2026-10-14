/**
 * Pregătește poza ÎN TELEFON, înainte de trimitere:
 * - o rotește corect și o micșorează (max. 2048px) → trimitere rapidă pe date mobile;
 * - o redesenează ca JPEG nou → dispar metadatele (locația GPS, modelul telefonului);
 * - pozele HEIC de pe iPhone devin JPEG (Safari știe să le citească).
 * Serverul face oricum aceeași curățare (a doua protecție).
 * Dacă browserul nu poate citi poza, se trimite originalul și decide serverul.
 */
const MAX_SIDE = 2048;

export interface PreparedPhoto {
  blob: Blob;
  /** true = poza a fost redesenată în browser (fără metadate). */
  processed: boolean;
}

export async function preparePhoto(file: File): Promise<PreparedPhoto> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const width = Math.round(bitmap.width * scale);
    const height = Math.round(bitmap.height * scale);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas indisponibil');
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.85),
    );
    if (!blob) throw new Error('conversie eșuată');
    return { blob, processed: true };
  } catch {
    return { blob: file, processed: false };
  }
}
