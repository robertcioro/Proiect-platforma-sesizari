import { describe, expect, it } from 'vitest';
import { contentSecurityPolicy, tileOrigin, pmtilesOrigin } from '../src/security-headers.ts';

describe('antetele de securitate', () => {
  it('CSP: nonce, fără eval în producție, fără încărcare în alte site-uri', () => {
    const csp = contentSecurityPolicy({ nonce: 'abc123', dev: false, https: true });
    expect(csp).toContain("script-src 'self' 'nonce-abc123' 'strict-dynamic'");
    expect(csp).not.toContain('unsafe-eval');
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain('upgrade-insecure-requests');
    expect(csp).toContain('img-src');
    expect(csp).toContain('https://tile.openstreetmap.org');
  });

  it('în dezvoltare permite eval; pe HTTP nu cere HTTPS', () => {
    const csp = contentSecurityPolicy({ nonce: 'x', dev: true, https: false });
    expect(csp).toContain("'unsafe-eval'");
    expect(csp).not.toContain('upgrade-insecure-requests');
  });

  it('formularele: doar spre același site, plus (pe site-ul de prezentare) originea portalului', () => {
    const base = { nonce: 'x', dev: false, https: true };
    expect(contentSecurityPolicy(base)).toContain("form-action 'self';");
    expect(contentSecurityPolicy({ ...base, formTarget: 'https://sesizo.ro/cale?x=1' })).toContain(
      "form-action 'self' https://sesizo.ro;",
    );
    expect(contentSecurityPolicy({ ...base, formTarget: 'javascript:alert(1)' })).toContain(
      "form-action 'self';",
    );
  });

  it('serverul de plăci al hărții: originea din șablon; valori greșite → implicit', () => {
    expect(tileOrigin('https://tiles.exemplu.ro/{z}/{x}/{y}.png')).toBe('https://tiles.exemplu.ro');
    expect(tileOrigin(undefined)).toBe('https://tile.openstreetmap.org');
    expect(tileOrigin('javascript:alert(1)')).toBe('https://tile.openstreetmap.org');
    expect(tileOrigin('nu e url')).toBe('https://tile.openstreetmap.org');
  });

  it('harta ca fișier PMTiles: pe același site ajunge „self”; pe alt domeniu, doar originea lui', () => {
    const csp = (tileUrl: string) =>
      contentSecurityPolicy({ nonce: 'n', dev: false, https: true, tileUrl });
    expect(csp('/date-harta/romania.pmtiles')).toContain("connect-src 'self';");
    expect(csp('https://cdn.exemplu.ro/harta/romania.pmtiles')).toContain(
      "connect-src 'self' https://cdn.exemplu.ro;",
    );
    // Un server de imagini nu primește voie la connect-src.
    expect(csp('https://tiles.exemplu.ro/{z}/{x}/{y}.png')).toContain("connect-src 'self';");
    expect(pmtilesOrigin('javascript:alert(1).pmtiles')).toBeNull();
  });
});
