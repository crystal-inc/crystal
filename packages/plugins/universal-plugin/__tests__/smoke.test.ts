import { describe, it, expect } from 'vitest';
import { SDK_API_VERSION } from '../src/index';

describe('@crystal/universal-plugin', () => {
  it('exposes an API version string', () => {
    expect(typeof SDK_API_VERSION).toBe('string');
  });
});
