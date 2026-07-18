import { describe, expect, it } from 'vitest';
import { createColorStop } from '../src';

describe('createColorStop', () => {
  it('assigns stable distinct identity independently of position and color', () => {
    let id = 0;
    const generateId = () => `stop-${++id}`;
    const options = {
      position: 0.5,
      color: { r: 1, g: 0, b: 0, a: 1 },
    };
    const first = createColorStop(options, generateId);
    const second = createColorStop(options, generateId);

    expect(first.id).toBe('stop-1');
    expect(second.id).toBe('stop-2');
    expect({ ...first, position: 0.9 }.id).toBe(first.id);
  });

  it('retains an explicit imported identity', () => {
    expect(createColorStop({
      id: 'imported-stop',
      position: 0,
      color: { r: 0, g: 0, b: 0, a: 1 },
    }).id).toBe('imported-stop');
  });
});
