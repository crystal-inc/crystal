import { describe, it, expect } from 'vitest';
import { convertPaintToNeutral } from '../../../src/convert/crystal/paint';
import { convertEffectToNeutral } from '../../../src/convert/crystal/effect';
import { Unavailable } from '../../../src/errors';

describe('crystal program items', () => {
  it('program paint is reported Unavailable', () => {
    const read = () => convertPaintToNeutral({ type: 'program', programId: 'p', inputs: {} });
    expect(read).toThrow(Unavailable);
    expect(read).toThrow(/program/);
  });

  it('program effect is reported Unavailable', () => {
    const read = () =>
      convertEffectToNeutral({ type: 'program', programId: 'p', inputs: {}, visible: true });
    expect(read).toThrow(Unavailable);
  });
});
