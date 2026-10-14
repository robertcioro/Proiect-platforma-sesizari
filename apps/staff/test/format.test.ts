import { describe, expect, it } from 'vitest';
import { daysUntil, relativeTime, reportTitle, statusTone } from '../src/lib/format';

const NOW = Date.parse('2026-10-14T12:00:00Z');
const H = 3_600_000;

describe('formatarea pentru panoul operatorului', () => {
  it('titlul: prima linie din descriere, scurtată; altfel categoria', () => {
    expect(reportTitle('Groapă în carosabil\nlângă școală', 'Drumuri')).toBe('Groapă în carosabil');
    expect(reportTitle(null, 'Drumuri')).toBe('Drumuri');
    expect(reportTitle('   ', 'Drumuri')).toBe('Drumuri');
    const long = 'x'.repeat(100);
    expect(reportTitle(long, 'Drumuri')).toHaveLength(68);
    expect(reportTitle(long, 'Drumuri').endsWith('…')).toBe(true);
  });

  it('zilele până la termen se rotunjesc în sus; depășirea se numără în zile întregi', () => {
    expect(daysUntil(new Date(NOW + 119 * H).toISOString(), NOW)).toBe(5);
    expect(daysUntil(new Date(NOW + 720 * H).toISOString(), NOW)).toBe(30);
    expect(daysUntil(new Date(NOW - 2 * H).toISOString(), NOW)).toBe(-0);
    expect(daysUntil(new Date(NOW - 27 * H).toISOString(), NOW)).toBe(-1);
  });

  it('timpul relativ e în română', () => {
    expect(relativeTime(new Date(NOW - 12 * 60_000).toISOString(), NOW)).toBe('acum 12 minute');
    expect(relativeTime(new Date(NOW - 24 * H).toISOString(), NOW)).toBe('ieri');
  });

  it('statusurile închise folosesc culorile „rezolvat” sau „respins”', () => {
    expect(statusTone('closed')).toBe('resolved');
    expect(statusTone('redirected')).toBe('rejected');
    expect(statusTone('in_progress')).toBe('in_progress');
  });
});
