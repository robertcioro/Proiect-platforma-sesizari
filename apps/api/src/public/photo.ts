import sharp from 'sharp';

export interface ProcessedPhoto {
  data: Buffer;
  contentType: 'image/jpeg';
  width: number;
  height: number;
}

export class InvalidPhotoError extends Error {}

const ACCEPTED_FORMATS = new Set(['jpeg', 'png', 'webp', 'heif', 'avif']);
const MAX_SIDE = 2048;

/**
 * Prelucrează poza trimisă de cetățean:
 * - verifică după conținut (nu după nume/extensie) că e cu adevărat o imagine acceptată;
 * - o rotește corect (după orientarea din telefon), apoi o micșorează la cel mult 2048px;
 * - o re-codează JPEG FĂRĂ metadate: dispar locația GPS exactă (EXIF), modelul telefonului etc.
 */
export async function processPhoto(input: Buffer): Promise<ProcessedPhoto> {
  let format: string | undefined;
  try {
    // limitInputPixels: refuză imaginile uriașe care ar bloca serverul („bombe” de pixeli).
    format = (await sharp(input, { limitInputPixels: 40_000_000 }).metadata()).format;
  } catch {
    throw new InvalidPhotoError('Fișierul nu este o imagine validă.');
  }
  if (!format || !ACCEPTED_FORMATS.has(format)) {
    throw new InvalidPhotoError('Format de imagine neacceptat.');
  }

  try {
    const { data, info } = await sharp(input, { limitInputPixels: 40_000_000, failOn: 'error' })
      .rotate()
      .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 82, mozjpeg: true })
      .toBuffer({ resolveWithObject: true });
    return { data, contentType: 'image/jpeg', width: info.width, height: info.height };
  } catch {
    // Ex. poze HEIC de pe iPhone pe care biblioteca nu le poate decoda.
    throw new InvalidPhotoError('Imaginea nu a putut fi citită. Încearcă o poză JPEG sau PNG.');
  }
}
