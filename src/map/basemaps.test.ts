import { describe, expect, it } from 'vitest';
import { guardNullComparisons } from './basemaps';

describe('guardNullComparisons', () => {
  it('guards a numeric comparison on a feature property', () => {
    const filter = ['all', ['<=', ['get', 'ref_length'], 6], ['match', ['get', 'network'], ['us-interstate'], true, false]];
    expect(guardNullComparisons(filter)).toEqual([
      'all',
      ['all', ['has', 'ref_length'], ['<=', ['get', 'ref_length'], 6]],
      ['match', ['get', 'network'], ['us-interstate'], true, false],
    ]);
  });

  it('leaves other expressions untouched', () => {
    const filter = ['==', ['get', 'class'], 'motorway'];
    expect(guardNullComparisons(filter)).toEqual(filter);
    expect(guardNullComparisons(['<=', ['zoom'], 6])).toEqual(['<=', ['zoom'], 6]);
  });
});
