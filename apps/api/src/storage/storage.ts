import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';

/**
 * Stocarea fișierelor (pozele sesizărilor). Acum: disc local.
 * Înainte de pilot se adaugă o implementare pentru stocare S3 în UE, cu aceeași interfață.
 */
export interface FileStorage {
  put(key: string, data: Buffer): Promise<void>;
  get(key: string): Promise<Buffer>;
  /** Șterge fișierul (dacă nu există, nu e o eroare). */
  delete(key: string): Promise<void>;
}

// Cheile au formă fixă (UUID-uri): <instituție>/<sesizare>/<fișier>.jpg pentru poze și
// <instituție>/branding/<fișier>.png pentru stemă. Orice altceva e refuzat,
// deci nu se poate ieși din folderul de stocare (ex. „../../.env”).
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const KEY_PATTERN = new RegExp(`^${UUID}/(${UUID}/${UUID}\\.jpg|branding/${UUID}\\.png)$`);

export function storageKey(institutionId: string, reportId: string, fileId: string): string {
  const key = `${institutionId}/${reportId}/${fileId}.jpg`;
  assertValidKey(key);
  return key;
}

export function brandingStorageKey(institutionId: string, fileId: string): string {
  const key = `${institutionId}/branding/${fileId}.png`;
  assertValidKey(key);
  return key;
}

function assertValidKey(key: string) {
  if (!KEY_PATTERN.test(key)) throw new Error(`Cheie de stocare invalidă: ${key}`);
}

export class LocalDiskStorage implements FileStorage {
  private readonly root: string;

  constructor(root: string) {
    this.root = resolve(root);
  }

  private pathFor(key: string): string {
    assertValidKey(key);
    const full = resolve(join(this.root, key));
    if (!full.startsWith(this.root + sep)) throw new Error('Cale în afara stocării');
    return full;
  }

  async put(key: string, data: Buffer): Promise<void> {
    const path = this.pathFor(key);
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    // Scriere atomică: întâi un fișier temporar, apoi redenumire.
    const tmp = `${path}.tmp`;
    await writeFile(tmp, data, { mode: 0o600 });
    await rename(tmp, path);
  }

  get(key: string): Promise<Buffer> {
    return readFile(this.pathFor(key));
  }

  async delete(key: string): Promise<void> {
    await rm(this.pathFor(key), { force: true });
  }
}
