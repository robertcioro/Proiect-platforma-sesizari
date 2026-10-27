import { Injectable } from '@nestjs/common';

/** O eroare a serverului (fără date personale: doar metoda, ruta generalizată și codul). */
export interface ServerError {
  at: string;
  method: string;
  route: string;
  status: number;
}

const KEEP = 200;
const DAY = 86_400_000;

/**
 * Starea tehnică văzută din interiorul acestui server: erorile din ultimele 24 de ore și ultima
 * rulare a lucrărilor automate. Ține totul în memorie (se golește la repornire; cu mai multe
 * servere, fiecare își vede doar erorile lui – la producție, un serviciu de monitorizare).
 */
@Injectable()
export class SystemHealthService {
  readonly startedAt = new Date();
  private readonly errors: ServerError[] = [];
  private lastJobs: { at: string; summary: Record<string, unknown> } | null = null;

  recordError(method: string, path: string, status: number): void {
    this.errors.push({ at: new Date().toISOString(), method, route: generalize(path), status });
    if (this.errors.length > KEEP) this.errors.splice(0, this.errors.length - KEEP);
  }

  recordJobs(summary: Record<string, unknown>): void {
    this.lastJobs = { at: new Date().toISOString(), summary };
  }

  snapshot(now = Date.now()) {
    const recent = this.errors.filter((e) => now - Date.parse(e.at) < DAY);
    return {
      startedAt: this.startedAt.toISOString(),
      errors24h: recent.length,
      recentErrors: recent.slice(-10).reverse(),
      lastJobs: this.lastJobs,
    };
  }
}

/**
 * Ruta fără identificatori (nu păstrăm linkuri personale sau coduri):
 * UUID → :id, linkuri lungi → :token, numere de sesizare → :cod, fără parametrii din „?”.
 */
export function generalize(path: string): string {
  return path
    .split('?')[0]!
    .split('/')
    .map((seg) => {
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(seg)) return ':id';
      if (/^SZ-\d{4}-\d+$/i.test(seg)) return ':cod';
      if (/^[A-Za-z0-9_-]{24,}$/.test(seg)) return ':token';
      return seg;
    })
    .join('/');
}
