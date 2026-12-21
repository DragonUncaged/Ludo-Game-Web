import { describe, expect, it } from 'vitest';
import { REACTIONS, isReaction } from '../src/index.js';

describe('isReaction', () => {
  it('accepts every reaction in the set', () => {
    for (const emoji of REACTIONS) expect(isReaction(emoji)).toBe(true);
  });

  it('rejects anything else a client might send', () => {
    for (const junk of ['💩', 'hello', '', '😂😂', 0, null, undefined, {}, ['😂']]) {
      expect(isReaction(junk)).toBe(false);
    }
  });
});
