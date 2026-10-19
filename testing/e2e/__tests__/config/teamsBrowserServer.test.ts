import assert from 'node:assert/strict';
import test from 'node:test';
import {
  teamsBrowserServices,
  assertTeamsBrowserServer,
} from '../../config/teamsBrowserServer.ts';

const teams = [['specs/teams/membership-journey.e2e.ts']];
test('only selected Teams native specs compose the paired browser product service', () => {
  assert.deepEqual(
    teamsBrowserServices(['specs/auth/session-survives-reset.e2e.ts']),
    [],
  );
  assert.equal(teamsBrowserServices(teams).length, 1);
});
test('paired browser refuses occupied ports and requires its product artifact', async () => {
  let artifacts = 0;
  await assert.rejects(
    assertTeamsBrowserServer(teams, {
      requireArtifact: () => {
        artifacts++;
        return 'artifact';
      },
      portFree: async () => false,
    }),
    /already occupied/,
  );
  assert.equal(artifacts, 1);
  await assertTeamsBrowserServer(['!specs/teams/membership-journey.e2e.ts'], {
    requireArtifact: () => {
      throw new Error('not needed');
    },
    portFree: async () => false,
  });
});
