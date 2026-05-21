import { describe, it, expect } from 'vitest';
import { getCreationConfigByType } from '@repo/engine/nodes';

describe('CreationHandler click-create config plumbing', () => {
  it('rect clickCreateSize is 100x100 (regression guard)', () => {
    expect(getCreationConfigByType('rect').clickCreateSize).toEqual({ width: 100, height: 100 });
  });

  it('text clickCreateSize is 0x24 (regression guard)', () => {
    expect(getCreationConfigByType('text').clickCreateSize).toEqual({ width: 0, height: 24 });
  });
});
