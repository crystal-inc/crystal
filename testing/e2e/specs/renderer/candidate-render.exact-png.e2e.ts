import { expect } from '@wdio/globals';

import {
  createCandidateRenderHarness,
  createHarness,
} from '../../harness/index.ts';
import { currentTestFile } from '../../harness/core/runtime/testFile.ts';
import { applyVisualProfile } from '../../harness/editor/visual/profile.ts';
import { matchReturnedPng } from '../../harness/editor/visual/matchReturnedPng.ts';

describe('renderer candidate export — exact returned PNG', () => {
  it('proves typed font readiness and exact detached-render parity', async () => {
    const { app, automationProfile, execution, input, target } =
      createHarness();
    await applyVisualProfile(target, automationProfile);
    // The capability corpus builds its own scene, so the only precondition is a
    // clean document.
    await app.prepareScenario('empty');
    const candidateRender = createCandidateRenderHarness(
      target,
      automationProfile,
      input,
    );

    const readiness = await candidateRender.run('missing-font-readiness');
    expect(readiness.status.state).toBe('failed');
    if (readiness.status.state !== 'failed') {
      throw new Error('Missing-font readiness unexpectedly returned PNG bytes');
    }
    expect(readiness.status.errors).toEqual([
      {
        kind: 'candidate-failure',
        stage: 'canonical-root',
        artifactId: 'canonical-root:0000',
        failure: {
          kind: 'missing-font',
          resourceId: '["Frontier Render Missing Font",400,"normal"]',
        },
      },
    ]);

    const result = await candidateRender.run('capability-corpus');
    expect(result.status.state).toBe('succeeded');
    if (result.status.state !== 'succeeded' || result.pngBytes === undefined) {
      throw new Error('Candidate capability corpus did not return PNG bytes');
    }
    await matchReturnedPng(
      { status: result.status, pngBytes: result.pngBytes },
      target,
      execution,
      'capability-corpus',
      currentTestFile(),
    );
  });
});
