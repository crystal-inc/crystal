import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startDistributionControl } from '../services/authStack/distributionControl.ts';
test('the isolated test operator requires its run capability and records only request classes', async () => {
  const control = await startDistributionControl({
    provision: async (edition) => ({
      email: 'fixture@test',
      password: 'throwaway',
      edition,
    }),
    setEdition: async () => ({
      edition: 'full',
      revision: '2',
      schemaVersion: 1,
      userId: 'fixture',
    }),
  });
  try {
    const refused = await fetch(`${control.origin}/provision`, {
      method: 'POST',
      body: JSON.stringify({ edition: 'full' }),
    });
    assert.equal(refused.status, 403);
    control.record(
      'server stdout: ' +
        JSON.stringify({
          req: {
            method: 'POST',
            url: '/rpc/projects/list?private=secret',
            headers: { authorization: 'secret' },
          },
        }),
    );
    const response = await fetch(`${control.origin}/requests?after=0`, {
      headers: { authorization: `Bearer ${control.key}` },
    });
    const records = await response.json();
    assert.deepEqual(records, {
      cursor: 1,
      truncated: false,
      requests: [{ id: 1, method: 'POST', path: '/rpc/projects/list' }],
    });
    const provisioned = await fetch(`${control.origin}/provision`, {
      method: 'POST',
      headers: { authorization: `Bearer ${control.key}` },
      body: JSON.stringify({ edition: 'local' }),
    });
    assert.equal((await provisioned.json()).edition, 'local');
  } finally {
    await control.close();
  }
});
