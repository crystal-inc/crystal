import assert from 'node:assert/strict';
import test from 'node:test';
import { blockTeamsHandoffScripts } from '../../../harness/teams/catalog.ts';
import { messageLinkForPath } from '../../../services/authStack/mailpit.ts';

test('confirmation uses the single actual delivered link including its token', () => {
  assert.equal(
    messageLinkForPath(
      'Open https://localhost/auth/confirm?token=actual',
      '/auth/confirm',
    ).searchParams.get('token'),
    'actual',
  );
});
test('ambiguous mailed confirmation and unrelated invitation links fail closed', () => {
  assert.throws(() =>
    messageLinkForPath(
      'https://localhost/auth/confirm?token=a https://localhost/auth/confirm?token=b',
      '/auth/confirm',
    ),
  );
  assert.throws(() =>
    messageLinkForPath('https://localhost/elsewhere?token=a', '/invitation'),
  );
});

test('handoff transport tightens every existing script directive and preserves duplicate cookies and other policy', () => {
  const cookie = {
    name: 'Set-Cookie',
    value: { type: 'string' as const, value: 'opaque-a=fixture; HttpOnly' },
  };
  const second = {
    name: 'Set-Cookie',
    value: { type: 'string' as const, value: 'opaque-b=fixture; HttpOnly' },
  };
  const unrelated = {
    name: 'Referrer-Policy',
    value: { type: 'string' as const, value: 'no-referrer' },
  };
  const result = blockTeamsHandoffScripts([
    cookie,
    second,
    unrelated,
    {
      name: 'Content-Security-Policy',
      value: {
        type: 'string',
        value:
          "default-src 'none'; script-src 'nonce-own'; style-src 'unsafe-inline'; script-src-elem 'nonce-own'; frame-ancestors 'none'",
      },
    },
  ]);
  assert.equal(result[0], cookie);
  assert.equal(result[1], second);
  assert.equal(result[2], unrelated);
  assert.equal(
    result[3]?.value.value,
    "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; script-src-elem 'none'; frame-ancestors 'none'",
  );
  assert.throws(() => blockTeamsHandoffScripts([cookie]));
  assert.throws(() =>
    blockTeamsHandoffScripts([
      {
        name: 'Content-Security-Policy',
        value: { type: 'string', value: "script-src-attr 'none'" },
      },
    ]),
  );
  assert.throws(() =>
    blockTeamsHandoffScripts([
      {
        name: 'Content-Security-Policy-Report-Only',
        value: { type: 'string', value: "script-src 'none'" },
      },
    ]),
  );
  assert.throws(() =>
    blockTeamsHandoffScripts([
      {
        name: 'Content-Security-Policy',
        value: { type: 'base64', value: 'opaque' },
      },
    ]),
  );
});
