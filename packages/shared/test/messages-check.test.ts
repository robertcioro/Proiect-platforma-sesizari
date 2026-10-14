import { describe, expect, it } from 'vitest';
import { checkMessages } from '../src/index.ts';

describe('checkMessages', () => {
  it('acceptă texte corecte, cu ș și ț cu virgulă', () => {
    expect(checkMessages({ a: { b: 'Sesizări, țară, învățământ' } })).toEqual([]);
  });

  it('semnalează ş/ţ cu sedilă și textele goale', () => {
    expect(checkMessages({ a: 'Ştiri', b: { c: 'ţară', d: '  ' } })).toEqual([
      'a: ş/ţ cu sedilă (folosește ș/ț cu virgulă)',
      'b.c: ş/ţ cu sedilă (folosește ș/ț cu virgulă)',
      'b.d: text gol',
    ]);
  });
});
