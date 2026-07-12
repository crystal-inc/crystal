import fc from 'fast-check';

export interface HeadlessMutationBatch {
  readonly leftNodeId: string;
  readonly rightNodeId: string;
  readonly leftSetId: string;
  readonly rightSetId: string;
}

const arbId = fc.stringMatching(/^[a-z][a-z0-9]{0,11}$/);

export const arbHeadlessMutationBatch: fc.Arbitrary<HeadlessMutationBatch> = fc
  .uniqueArray(arbId, { minLength: 4, maxLength: 4 })
  .map(([leftNodeId, rightNodeId, leftSetId, rightSetId]) => ({
    leftNodeId: leftNodeId!,
    rightNodeId: rightNodeId!,
    leftSetId: leftSetId!,
    rightSetId: rightSetId!,
  }));
