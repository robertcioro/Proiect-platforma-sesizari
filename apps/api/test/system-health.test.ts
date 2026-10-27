import { describe, expect, it } from 'vitest';
import { generalize, SystemHealthService } from '../src/platform/system-health.service.js';

describe('sănătatea tehnică', () => {
  it('rutele erorilor nu păstrează identificatori, linkuri personale sau coduri', () => {
    expect(generalize('/reports/0b9f4c2e-1111-4a2b-9c3d-123456789abc/actions')).toBe(
      '/reports/:id/actions',
    );
    expect(generalize('/public/track/u79rgYJmRiySzfTZsKKyFiX_lEGpGmhou5IjYNlftEc')).toBe(
      '/public/track/:token',
    );
    expect(generalize('/public/institutions/demo-nord/reports/SZ-2026-000012/support?x=1')).toBe(
      '/public/institutions/demo-nord/reports/:cod/support',
    );
  });

  it('numără doar erorile din ultimele 24 de ore și păstrează ultimele', () => {
    const h = new SystemHealthService();
    h.recordError('GET', '/x', 500);
    h.recordError('POST', '/y', 503);
    const now = Date.now();
    expect(h.snapshot(now).errors24h).toBe(2);
    expect(h.snapshot(now).recentErrors[0]).toMatchObject({
      method: 'POST',
      route: '/y',
      status: 503,
    });
    expect(h.snapshot(now + 25 * 3_600_000).errors24h).toBe(0);
  });
});
