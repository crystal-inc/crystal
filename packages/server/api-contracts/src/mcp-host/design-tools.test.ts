import { expect, it } from 'vitest';
import { DesignToolRequestSchema } from './design-tools';

const request = {
  action: 'call',
  connectionId: '550e8400-e29b-41d4-a716-446655440000',
  documentId: 'local-doc',
  editorContext: { pageId: 'page-1', selectedIds: ['frame-1'] },
  name: 'read',
  args: { ids: ['frame-1'] },
  activityStream: true,
};
it('shares the strict hosted design tool request for native helper execution', () => {
  expect(DesignToolRequestSchema.parse(request)).toEqual(request);
  expect(
    DesignToolRequestSchema.safeParse({ ...request, principal: 'forged' })
      .success,
  ).toBe(false);
  expect(
    DesignToolRequestSchema.safeParse({ ...request, connectionId: 'not-uuid' })
      .success,
  ).toBe(false);
  expect(
    DesignToolRequestSchema.safeParse({
      ...request,
      documentId: 'x'.repeat(513),
    }).success,
  ).toBe(false);
  expect(
    DesignToolRequestSchema.safeParse({
      ...request,
      editorContext: { pageId: null, selectedIds: Array(257).fill('node') },
    }).success,
  ).toBe(false);
});
