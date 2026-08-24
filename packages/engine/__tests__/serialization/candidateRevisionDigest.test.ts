import { describe, expect, it } from 'vitest';
import {
  BUNDLED_INTER_CANDIDATE_RESOURCE_MANIFEST,
  prepareCandidateRevisionPayload,
} from '../../src/serialization';
import { hashCanonicalJsonValue } from '@repo/shared';

const payload = () => ({
  rootIds: ['draft:root'],
  operations: [{ kind: 'insertNode', node: { id: 'draft:root' } }],
  snapshot: { schemaVersion: 5, pageId: 'page-1' },
  resources: BUNDLED_INTER_CANDIDATE_RESOURCE_MANIFEST,
});

describe('candidate revision digest', () => {
  it('is canonical, domain-separated, and sensitive to every authorizing payload field', () => {
    const original = payload();
    const prepared = prepareCandidateRevisionPayload(original);
    const digest = prepared.revisionDigest;

    expect(digest).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(
      hashCanonicalJsonValue({
        domain: 'other-domain',
        payload: prepared.payload,
      }),
    ).not.toBe(digest);
    expect(
      prepareCandidateRevisionPayload({
        resources: original.resources,
        snapshot: original.snapshot,
        operations: original.operations,
        rootIds: original.rootIds,
      }).revisionDigest,
    ).toBe(digest);
    expect(
      prepareCandidateRevisionPayload({
        ...original,
        rootIds: ['draft:other'],
      }).revisionDigest,
    ).not.toBe(digest);
    expect(
      prepareCandidateRevisionPayload({
        ...original,
        operations: [{ kind: 'removeNode', nodeId: 'draft:root' }],
      }).revisionDigest,
    ).not.toBe(digest);
    expect(
      prepareCandidateRevisionPayload({
        ...original,
        snapshot: { ...original.snapshot, pageId: 'page-2' },
      }).revisionDigest,
    ).not.toBe(digest);
    expect(
      prepareCandidateRevisionPayload({
        ...original,
        resources: {
          ...original.resources,
          fonts: original.resources.fonts.map((font, index) =>
            index === 0 ? { ...font, family: 'Changed' } : font,
          ),
        },
      }).revisionDigest,
    ).not.toBe(digest);
  });

  it('does not admit diagnostics, transport source identity, or raw bodies', () => {
    const exact = payload();
    const digest = prepareCandidateRevisionPayload(exact).revisionDigest;
    for (const excluded of [
      { kind: 'candidate-revision' },
      { runId: 'other-run' },
      { candidateId: 'other-candidate' },
      { revision: 99 },
      { baseRevision: 98 },
      { revisionDigest: `sha256:${'f'.repeat(64)}` },
      { sourceHash: `sha256:${'a'.repeat(64)}` },
      { diagnostics: ['not authoritative'] },
      { bytes: new Uint8Array([1, 2, 3]) },
    ]) {
      expect(
        prepareCandidateRevisionPayload({ ...exact, ...excluded })
          .revisionDigest,
      ).toBe(digest);
    }
  });

  it('owns and freezes the exact payload that was hashed', () => {
    const input = payload();
    const prepared = prepareCandidateRevisionPayload(input);
    input.rootIds[0] = 'mutated-root';
    input.operations[0]!.kind = 'removeNode';
    input.snapshot.pageId = 'mutated-page';

    expect(prepared.payload.rootIds).toEqual(['draft:root']);
    expect(prepared.payload.operations).toEqual([
      { kind: 'insertNode', node: { id: 'draft:root' } },
    ]);
    expect(prepared.payload.snapshot).toEqual({
      schemaVersion: 5,
      pageId: 'page-1',
    });
    expect(Object.isFrozen(prepared.payload)).toBe(true);
    expect(Object.isFrozen(prepared.payload.operations)).toBe(true);
  });
});
