import { describe, expect, it } from 'vitest';
import { buildUniversalPlugin, projectHostManifest } from '@glaze/universal-plugin/tooling';

describe('tooling public surface', () => {
  it('exports the single build and manifest-projection pipeline', () => {
    expect(buildUniversalPlugin).toBeTypeOf('function');
    expect(projectHostManifest).toBeTypeOf('function');
  });
});
