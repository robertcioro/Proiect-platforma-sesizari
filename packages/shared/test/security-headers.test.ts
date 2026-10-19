import { describe, expect, it } from 'vitest';
import { contentSecurityPolicy, tileOrigin } from '../src/security-headers.ts';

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

  it('serverul de plăci al hărții: originea din șablon; valori greșite → implicit', () => {
    expect(tileOrigin('https://tiles.exemplu.ro/{z}/{x}/{y}.png')).toBe('https://tiles.exemplu.ro');
    expect(tileOrigin(undefined)).toBe('https://tile.openstreetmap.org');
    expect(tileOrigin('javascript:alert(1)')).toBe('https://tile.openstreetmap.org');
    expect(tileOrigin('nu e url')).toBe('https://tile.openstreetmap.org');
  });
});
