import { fc } from '@fast-check/vitest';
import type {
  CandidateRenderRequiredResourceV1,
  CandidateRenderResourceAcknowledgementV1,
} from '../../../src/render-core/candidateRenderContracts';
import type { SceneResourceCollectionDiagnosticV1 } from '../../../src/render-core/collectSceneResources';

const FONT_HASH = `sha256:${'a'.repeat(64)}`;
const IMAGE_HASH = `sha256:${'b'.repeat(64)}`;
const WRONG_HASH = `sha256:${'c'.repeat(64)}`;

const resourceSeedArb = fc.record({
  kind: fc.constantFrom('font' as const, 'image' as const),
  id: fc.string({ minLength: 1, maxLength: 8 }),
  byteLength: fc.integer({ min: 1, max: 64 }),
  width: fc.integer({ min: 1, max: 32 }),
  height: fc.integer({ min: 1, max: 32 }),
});

export const requiredResourcesArb = fc
  .uniqueArray(resourceSeedArb, {
    minLength: 0,
    maxLength: 12,
    selector: ({ kind, id }) => `${kind}\u0000${id}`,
  })
  .map((resources): readonly CandidateRenderRequiredResourceV1[] =>
    Object.freeze(
      resources.map((resource) =>
        resource.kind === 'font'
          ? Object.freeze({
              kind: 'font' as const,
              id: resource.id,
              contentHash: FONT_HASH,
              byteLength: resource.byteLength,
              family: `Family-${resource.id}`,
              weight: 400,
              style: 'normal' as const,
            })
          : Object.freeze({
              kind: 'image' as const,
              id: resource.id,
              contentHash: IMAGE_HASH,
              byteLength: resource.byteLength,
              mimeType: 'image/png' as const,
              declaredWidth: resource.width,
              declaredHeight: resource.height,
            }),
      ),
    ),
  );

export function readyAcknowledgement(
  resource: CandidateRenderRequiredResourceV1,
): CandidateRenderResourceAcknowledgementV1 {
  return resource.kind === 'font'
    ? Object.freeze({
        status: 'ready',
        kind: 'font',
        id: resource.id,
        contentHash: resource.contentHash,
        byteLength: resource.byteLength,
      })
    : Object.freeze({
        status: 'ready',
        kind: 'image',
        id: resource.id,
        contentHash: resource.contentHash,
        byteLength: resource.byteLength,
        decodedWidth: resource.declaredWidth,
        decodedHeight: resource.declaredHeight,
      });
}

type AcknowledgementMode =
  | 'ready'
  | 'unsupported'
  | 'identity-mismatch'
  | 'duplicate'
  | 'missing';

function acknowledgementsFor(
  resource: CandidateRenderRequiredResourceV1,
  mode: AcknowledgementMode,
): CandidateRenderResourceAcknowledgementV1[] {
  if (mode === 'missing') return [];
  const ready = readyAcknowledgement(resource);
  if (mode === 'ready') return [ready];
  if (mode === 'duplicate') return [ready, ready];
  if (mode === 'identity-mismatch') {
    return [Object.freeze({ ...ready, contentHash: WRONG_HASH })];
  }
  return [
    Object.freeze({
      status: 'unsupported',
      kind: resource.kind,
      id: resource.id,
      contentHash: resource.contentHash,
      byteLength: resource.byteLength,
      reason: `unsupported-${resource.id}`,
    }),
  ];
}

export const acknowledgementScenarioArb = requiredResourcesArb.chain(
  (requiredResources) =>
    fc
      .array(
        fc.constantFrom<AcknowledgementMode>(
          'ready',
          'unsupported',
          'identity-mismatch',
          'duplicate',
          'missing',
        ),
        {
          minLength: requiredResources.length,
          maxLength: requiredResources.length,
        },
      )
      .map((modes) => ({
        requiredResources,
        acknowledgements: requiredResources.flatMap((resource, index) =>
          acknowledgementsFor(resource, modes[index]!),
        ),
      })),
);

export const validBijectionArb = requiredResourcesArb.map(
  (requiredResources) => ({
    requiredResources,
    acknowledgements: requiredResources.map(readyAcknowledgement),
  }),
);

const referencedByArb = fc.oneof(
  fc.record({
    kind: fc.constant('node' as const),
    id: fc.string({ minLength: 1, maxLength: 8 }),
  }),
  fc.record({
    kind: fc.constant('variable' as const),
    id: fc.string({ minLength: 1, maxLength: 8 }),
  }),
  fc.record({
    kind: fc.constant('variable-mode' as const),
    id: fc.string({ minLength: 1, maxLength: 8 }),
  }),
  fc.record({
    kind: fc.constant('variable-collection' as const),
    id: fc.string({ minLength: 1, maxLength: 8 }),
  }),
);

export const collectionDiagnosticsArb: fc.Arbitrary<
  readonly SceneResourceCollectionDiagnosticV1[]
> = fc.array(
  fc.record({
    kind: fc.constant('missing-resource' as const),
    resourceKind: fc.constantFrom(
      'font' as const,
      'image' as const,
      'variable' as const,
      'variable-set' as const,
      'variable-mode' as const,
      'variable-collection' as const,
    ),
    resourceId: fc.string({ minLength: 1, maxLength: 8 }),
    referencedBy: referencedByArb,
  }),
  { maxLength: 24 },
);

export function rotate<T>(values: readonly T[], offset: number): readonly T[] {
  if (values.length === 0) return [];
  const normalized = offset % values.length;
  return [...values.slice(normalized), ...values.slice(0, normalized)];
}
