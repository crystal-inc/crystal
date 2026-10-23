import assert from 'node:assert/strict';
import test from 'node:test';
import { grantFullE2EActor } from '../services/authStack/actorProductAccess.ts';
const access = {
  schemaVersion: 1,
  userId: 'owned-test-user',
  edition: 'local',
  revision: '1',
} as const;
test('grants an explicitly owned test actor through CAS instead of client flags', async () => {
  let body: unknown;
  const result = await grantFullE2EActor(access, {
    origin: 'http://127.0.0.1:5555',
    key: 'a'.repeat(64),
    fetch: async (_url, options) => {
      body = JSON.parse(String(options?.body));
      return new Response(
        JSON.stringify({ ...access, edition: 'full', revision: '2' }),
      );
    },
  });
  assert.equal(result.edition, 'full');
  assert.deepEqual(body, {
    userId: access.userId,
    edition: 'full',
    revision: '1',
  });
});
test('refuses a foreign operator and mismatched principal results', async () => {
  await assert.rejects(
    grantFullE2EActor(access, {
      origin: 'https://api.crystal.design',
      key: 'a'.repeat(64),
    }),
    /owned/,
  );
  await assert.rejects(
    grantFullE2EActor(access, {
      origin: 'http://127.0.0.1:5555',
      key: 'a'.repeat(64),
      fetch: async () =>
        new Response(
          JSON.stringify({
            ...access,
            userId: 'foreign',
            edition: 'full',
            revision: '2',
          }),
        ),
    }),
    /principal/,
  );
});
