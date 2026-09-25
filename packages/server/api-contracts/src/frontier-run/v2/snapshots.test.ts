import { NATIVE_SCENE_SERIALIZED_DOCUMENT_MAX_LENGTH } from '@repo/engine/serialization';
import { CANONICAL_JSON_LIMITS, hashCanonicalJsonValue } from '@repo/shared';
import { describe, expect, it } from 'vitest';
import { CheckpointArtifactSchema } from './snapshots';

describe('checkpoint artifact document bound', () => {
  it('promises no document longer than the hasher will accept', () => {
    const declared =
      CheckpointArtifactSchema.shape.serializedDocument.maxLength;

    expect(declared).toBe(NATIVE_SCENE_SERIALIZED_DOCUMENT_MAX_LENGTH);
    // The bound the contract publishes is the one the checkpoint sites state
    // to the hasher, so a document the contract admits is a document that can
    // be hashed on both sides of the trust boundary.
    expect(
      hashCanonicalJsonValue(
        { serializedDocument: 'x'.repeat(CANONICAL_JSON_LIMITS.maxStringLength + 1) },
        { maxStringLength: declared ?? 0 },
      ),
    ).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it('admits a page-sized document and refuses one past the bound', () => {
    const artifact = (serializedDocument: string) => ({
      schemaVersion: 1 as const,
      manifest: null,
      serializedDocument,
      resources: [],
    });
    const pageSized = 'x'.repeat(60_000);

    // The manifest is deliberately invalid, so a success here would be wrong;
    // what is asserted is WHICH field the schema complains about.
    const admitted = CheckpointArtifactSchema.safeParse(artifact(pageSized));
    expect(
      admitted.success ||
        admitted.error.issues.some((issue) =>
          issue.path.includes('serializedDocument'),
        ),
    ).toBe(false);

    const refused = CheckpointArtifactSchema.safeParse(
      artifact(
        'x'.repeat(NATIVE_SCENE_SERIALIZED_DOCUMENT_MAX_LENGTH + 1),
      ),
    );
    expect(refused.success).toBe(false);
    expect(
      refused.success ||
        refused.error.issues.some((issue) =>
          issue.path.includes('serializedDocument'),
        ),
    ).toBe(true);
  });
});
