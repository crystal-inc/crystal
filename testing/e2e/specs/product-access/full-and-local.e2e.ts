import { expect } from '@wdio/globals';
import { createDistributionRig } from '../../harness/distribution/distributionRig.ts';
describe('free and pro product editions', () => {
  const rig = createDistributionRig();
  after(() => rig.restoreAccount());
  it('retains Pro cloud synchronization and the deterministic agent in the same bundle', async () => {
    await rig.useEdition('pro');
    const result = await rig.cloudAndAgent();
    expect(result.cloudReopened).toBe(true);
    expect(result.agentFrame).toBe('Agent Hero');
  });
  it('admits Free through auth only and explains an unsupported browser host', async () => {
    await rig.useEdition('free');
    await rig.startRecording();
    const access = await rig.accessSurface();
    expect(access.edition).toBe('free');
    expect(access.ai).toBe(false);
    expect(access.cloud).toBe(false);
    if (rig.target.os === 'web') expect(access.requiresNative).toBe(true);
    else expect(access.localLibrary).toBe(true);
    expect(await rig.productRequests()).toEqual([]);
    expect(await rig.browserProductRequests()).toEqual([]);
  });
  it('applies an operator grant and downgrade without converting existing local files', async () => {
    await rig.useEdition('free');
    await rig.grant('pro');
    expect((await rig.accessSurface()).edition).toBe('pro');
    await rig.grant('free');
    expect((await rig.accessSurface()).edition).toBe('free');
    expect((await rig.accessSurface()).cloud).toBe(false);
  });
});
