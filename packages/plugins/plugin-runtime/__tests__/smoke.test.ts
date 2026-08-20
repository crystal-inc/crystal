import { describe, expect, it } from 'vitest';

import * as pluginRuntime from '../src/index';

describe('@crystal/plugin-runtime', () => {
  it('exposes a public package root', () => {
    expect(pluginRuntime).toBeDefined();
  });
});
