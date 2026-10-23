import { expect } from '@wdio/globals';
import { createDistributionRig } from '../../harness/distribution/distributionRig.ts';
describe('full and local product editions', () => {
  const rig = createDistributionRig();
  after(() => rig.restoreAccount());
  it('retains full cloud synchronization and the deterministic agent in the same bundle', async () => {
    await rig.useEdition('full');
    const result = await rig.cloudAndAgent();
    expect(result.cloudReopened).toBe(true);
    expect(result.agentFrame).toBe('Agent Hero');
  });
  it('admits Local through auth only and explains an unsupported browser host', async () => {
    await rig.useEdition('local');
    await rig.startRecording();
    const access = await rig.accessSurface();
    expect(access.edition).toBe('local');
    expect(access.ai).toBe(false);
    expect(access.cloud).toBe(false);
    if (rig.target.os === 'web') expect(access.requiresNative).toBe(true);
    else expect(access.localLibrary).toBe(true);
    expect(await rig.productRequests()).toEqual([]);
    expect(await rig.browserProductRequests()).toEqual([]);
  });
  it('applies an operator grant and downgrade without converting existing local files', async () => {
    await rig.useEdition('local');
    await rig.grant('full');
    expect((await rig.accessSurface()).edition).toBe('full');
    await rig.grant('local');
    expect((await rig.accessSurface()).edition).toBe('local');
    expect((await rig.accessSurface()).cloud).toBe(false);
  });
});
