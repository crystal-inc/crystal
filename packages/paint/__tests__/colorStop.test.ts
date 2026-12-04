import { describe, expect, it } from 'vitest';
import { createColorStop } from '../src';

describe('createColorStop', () => {
  it('generates distinct identities and preserves imported identities', () => {
    let nextId = 0;
    const generateId = () => `stop-${++nextId}`;
    const options = {
      position: 0.5,
      color: { r: 1, g: 0, b: 0, a: 1 },
    };

    expect(createColorStop(options, generateId).id).toBe('stop-1');
    expect(createColorStop(options, generateId).id).toBe('stop-2');
    expect(
      createColorStop({ ...options, id: 'imported-stop' }, generateId).id,
    ).toBe('imported-stop');
  });
});
