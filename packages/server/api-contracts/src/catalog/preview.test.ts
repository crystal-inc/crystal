import { expect, it } from 'vitest';
import {
  workspacePreviewAssetSchema,
  workspacePreviewManifestSchema,
  getPreviewManifestsSchema,
  markPreviewStaleSchema,
  pagePreviewRecordSchema,
  listPagePreviewsSchema,
} from './preview';

it('bounds batches and validates canonical base64 JPEG transport', () => {
  expect(
    workspacePreviewAssetSchema.parse({
      bytesBase64: '/9j/',
      mimeType: 'image/jpeg',
    }),
  ).toEqual({ bytesBase64: '/9j/', mimeType: 'image/jpeg' });
  for (const bytesBase64 of [
    '%%%=',
    'A',
    'AB==',
    'AAA',
    'A=AA',
    'AAAA\n',
    'a'.repeat(4 * Math.ceil((1024 * 1024) / 3) + 4),
  ]) {
    expect(
      workspacePreviewAssetSchema.safeParse({
        bytesBase64,
        mimeType: 'image/jpeg',
      }).success,
    ).toBe(false);
  }
  expect(
    getPreviewManifestsSchema.safeParse({
      workspaceIds: Array.from({ length: 101 }, (_, n) => `file-${n}`),
      at: 0,
    }).success,
  ).toBe(false);
  expect(
    markPreviewStaleSchema.safeParse({
      workspaceId: 'file',
      sourceRevision: 'revision',
      firstPageId: null,
      rendererVersion: 'v1',
      preset: 'workspace-card-v1',
      width: 0,
      height: 100,
      at: 0,
    }).success,
  ).toBe(false);
});
it('retains existing manifest fields and refuses a lease for another workspace', () => {
  const manifest = {
    workspaceId: 'file',
    preset: 'workspace-card-v1',
    rendererVersion: 'v1',
    width: 400,
    height: 300,
    targetRevision: 'target',
    renderedRevision: null,
    firstPageId: null,
    reference: null,
    status: 'generating',
    generatedAt: null,
    lastFailureAt: null,
    lease: {
      id: 'lease',
      workspaceId: 'file',
      sourceRevision: 'target',
      firstPageId: null,
      expiresAt: 100,
    },
  };
  expect(workspacePreviewManifestSchema.parse(manifest)).toEqual(manifest);
  expect(
    workspacePreviewManifestSchema.safeParse({
      ...manifest,
      lease: { ...manifest.lease, workspaceId: 'other' },
    }).success,
  ).toBe(false);
});

it('describes one page preview record: the page-card preset at 720 × 450', () => {
  const record = {
    workspaceId: 'file',
    pageId: 'page-1',
    preset: 'page-card-v1',
    fingerprint: 'pf1:abc',
    reference: 'reference',
    width: 720,
    height: 450,
    incomplete: false,
    renderedAt: 1,
  };
  expect(pagePreviewRecordSchema.parse(record)).toEqual(record);
  for (const invalid of [
    { ...record, preset: 'workspace-card-v1' },
    { ...record, width: 960 },
    { ...record, height: 600 },
    { ...record, reference: '' },
    { ...record, extra: true },
  ])
    expect(pagePreviewRecordSchema.safeParse(invalid).success).toBe(false);
  expect(listPagePreviewsSchema.safeParse({ workspaceId: 'file' }).success).toBe(
    true,
  );
});
