import { describe, expect, it } from 'vitest';
import { CANONICAL_JSON_LIMITS, hashCanonicalJsonValue } from '@repo/shared';
import {
  NATIVE_SCENE_SERIALIZED_DOCUMENT_MAX_LENGTH,
  NATIVE_SCENE_SNAPSHOT_LIMITS,
} from '../../src/serialization';

describe('serialized scene document bound', () => {
  it('is the snapshot byte budget read as UTF-16 code units', () => {
    expect(NATIVE_SCENE_SERIALIZED_DOCUMENT_MAX_LENGTH).toBe(
      NATIVE_SCENE_SNAPSHOT_LIMITS.maxCanonicalJsonBytes,
    );
  });

  it('is a document bound, not the per-field one', () => {
    expect(NATIVE_SCENE_SERIALIZED_DOCUMENT_MAX_LENGTH).toBeGreaterThan(
      CANONICAL_JSON_LIMITS.maxStringLength,
    );
    expect(NATIVE_SCENE_SNAPSHOT_LIMITS.maxStringLength).toBe(
      CANONICAL_JSON_LIMITS.maxStringLength,
    );
  });

  it('is a budget the canonical hasher accepts as a stated string bound', () => {
    expect(
      hashCanonicalJsonValue(
        {
          serializedDocument: 'x'.repeat(
            CANONICAL_JSON_LIMITS.maxStringLength + 1,
          ),
        },
        { maxStringLength: NATIVE_SCENE_SERIALIZED_DOCUMENT_MAX_LENGTH },
      ),
    ).toMatch(/^sha256:[0-9a-f]{64}$/);
  });
});
