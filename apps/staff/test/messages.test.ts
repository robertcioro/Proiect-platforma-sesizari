// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkMessages } from '@sesizo/shared';

const messages = JSON.parse(
  readFileSync(new URL('../messages/ro.json', import.meta.url), 'utf8'),
) as Record<string, unknown>;

describe('textele interfeței (ro.json)', () => {
  it('sunt complete și folosesc diacriticele corecte (ș, ț cu virgulă)', () => {
    expect(checkMessages(messages)).toEqual([]);
  });
});
