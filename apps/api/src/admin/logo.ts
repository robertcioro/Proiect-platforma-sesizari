import sharp from 'sharp';

export const LOGO_MAX_BYTES = 1024 * 1024;
const MAX_SIDE = 256;
// Fără SVG: un SVG poate conține cod care rulează în browser. Fără GIF animat etc.
const ACCEPTED = new Set(['png', 'jpeg', 'webp']);

export class InvalidLogoError extends Error {}

/**
 * Stema instituției: verificată după conținut (nu după nume/extensie), redimensionată la cel mult
 * 256 px și re-codată PNG (păstrează transparența), fără metadate.
 */
export async function processLogo(
  input: Buffer,
): Promise<{ data: Buffer; width: number; height: number }> {
  let format: string | undefined;
  try {
    format = (await sharp(input, { limitInputPixels: 25_000_000 }).metadata()).format;
  } catch {
    throw new InvalidLogoError('Fișierul nu este o imagine validă.');
  }
  if (!format || !ACCEPTED.has(format)) {
    throw new InvalidLogoError('Folosește o imagine PNG, JPEG sau WebP.');
  }
  try {
    const { data, info } = await sharp(input, { limitInputPixels: 25_000_000, failOn: 'error' })
      .rotate()
      .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: 'inside', withoutEnlargement: true })
      .png({ compressionLevel: 9 })
      .toBuffer({ resolveWithObject: true });
    return { data, width: info.width, height: info.height };
  } catch {
    throw new InvalidLogoError('Imaginea nu a putut fi citită.');
  }
}
