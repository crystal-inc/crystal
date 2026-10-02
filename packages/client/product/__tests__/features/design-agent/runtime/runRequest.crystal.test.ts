import { describe, expect, it } from 'vitest';
import { buildRunRequest } from '../../../../src/features/design-agent/runtime/runRequest';
import { requestSnapshot } from '../_runRequestFixtures';

describe('buildRunRequest · crystal authoring', () => {
  it('carries crystal authoring and the owned roots the user handed the run', () => {
    expect(
      buildRunRequest(
        {
          ...requestSnapshot(),
          logicalPageId: 'page-1',
          authoring: 'crystal',
          ownedRootIds: ['hero'],
        },
        'Add a footer',
      ),
    ).toMatchObject({ authoring: 'crystal', ownedRootIds: ['hero'] });
  });

  it('keeps a request that names no authoring a candidate run with no owned roots', () => {
    expect(buildRunRequest(requestSnapshot(), 'Add a footer')).toMatchObject({
      authoring: 'candidate',
      ownedRootIds: [],
    });
  });
});
