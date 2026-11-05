import { expect, it } from 'vitest';
import { LocalAiDeviceFrameSchema, LocalAiEnvelopeSchema } from './execution';
import { LocalAiHelperEnvelopeSchema } from './helper';

it.each([
  {
    kind: 'provider-connect',
    provider: 'codex',
    request: { action: 'start', method: 'api', apiKey: 'fixture-only' },
  },
  { kind: 'provider-binaries', codex: '/owned/codex', claude: '/owned/claude' },
  { kind: 'provider-auth-startup' },
  { kind: 'provider-connection', result: { phase: 'cancelled' } },
])('keeps $kind confined to local helper transport', (payload) => {
  const frame = { version: 1, requestId: 'control', sequence: 0, payload };
  expect(LocalAiHelperEnvelopeSchema.safeParse(frame).success).toBe(true);
  expect(LocalAiEnvelopeSchema.safeParse(frame).success).toBe(false);
  expect(LocalAiDeviceFrameSchema.safeParse(payload).success).toBe(false);
});

it('keeps helper controls strict and retains execution envelope validation', () => {
  const header = { version: 1, requestId: 'control', sequence: 0 };
  expect(
    LocalAiHelperEnvelopeSchema.safeParse({
      ...header,
      payload: {
        kind: 'provider-binaries',
        codex: '/owned/codex',
        claude: '/owned/claude',
        argv: ['--unsafe'],
      },
    }).success,
  ).toBe(false);
  expect(
    LocalAiHelperEnvelopeSchema.safeParse({
      ...header,
      payload: { kind: 'canvas-response' },
    }).success,
  ).toBe(false);
  expect(
    LocalAiHelperEnvelopeSchema.safeParse({
      ...header,
      payload: { kind: 'discover' },
    }).success,
  ).toBe(true);
});

it.each([
  { kind: 'local-project-create', name: 'new-app' },
  { kind: 'local-project-create', directory: '/Users/example/Desktop/app' },
  {
    kind: 'local-project-created',
    project: { directory: '/Users/example/.crystal/projects/app' },
  },
  { kind: 'local-project-error', code: 'INSUFFICIENT_SPACE' },
])('keeps $kind local to the desktop helper', (payload) => {
  const frame = { version: 1, requestId: 'project', sequence: 0, payload };
  expect(LocalAiHelperEnvelopeSchema.safeParse(frame).success).toBe(true);
  expect(LocalAiEnvelopeSchema.safeParse(frame).success).toBe(false);
  expect(LocalAiDeviceFrameSchema.safeParse(payload).success).toBe(false);
});

it.each([
  {
    kind: 'code-project',
    workspaceId: 'workspace',
    operationId: 'operation',
    input: {
      action: 'reserve',
      leaseId: 'b4ab4df6-a567-4f38-a564-b1a889f6cda8',
    },
  },
  {
    kind: 'code-project',
    workspaceId: 'workspace',
    operationId: 'operation',
    input: {
      action: 'release',
      leaseId: 'b4ab4df6-a567-4f38-a564-b1a889f6cda8',
    },
  },
  {
    kind: 'code-project-result',
    result: {
      reservation: {
        project: null,
        leaseId: 'b4ab4df6-a567-4f38-a564-b1a889f6cda8',
      },
    },
  },
  { kind: 'code-project-result', result: { released: true, retained: false } },
])(
  'keeps project pool controls confined to local helper transport: $kind',
  (payload) => {
    const frame = { version: 1, requestId: 'pool', sequence: 0, payload };
    expect(LocalAiHelperEnvelopeSchema.safeParse(frame).success).toBe(true);
    expect(LocalAiEnvelopeSchema.safeParse(frame).success).toBe(false);
    expect(LocalAiDeviceFrameSchema.safeParse(payload).success).toBe(false);
  },
);

it.each([
  {
    kind: 'repository-connection',
    request: { action: 'status' },
    runtime: {
      git: null,
      github: '/private/gh',
      gitExecPath: '/private/git/libexec/git-core',
    },
  },
  {
    kind: 'repository-connection-result',
    result: { status: 'connected', account: { id: 1, login: 'designer' } },
  },
  {
    kind: 'repository-connection-result',
    result: {
      status: 'pending',
      authorization: {
        id: 'login',
        userCode: 'ABCD-EFGH',
        verificationUri: 'https://github.com/login/device',
      },
    },
  },
  { kind: 'repository-connection-error', code: 'REPOSITORY_AUTH_REQUIRED' },
  {
    kind: 'code-project',
    workspaceId: 'workspace',
    operationId: 'import',
    input: {
      action: 'clone_source',
      source: { kind: 'url', url: 'git@gitlab.com:team/app.git' },
    },
    runtime: { git: '/private/git', github: null },
  },
])(
  'accepts repository controls only on the local transport: $kind',
  (payload) => {
    const frame = { version: 1, requestId: 'repository', sequence: 0, payload };
    expect(LocalAiHelperEnvelopeSchema.safeParse(frame).success).toBe(true);
    expect(LocalAiEnvelopeSchema.safeParse(frame).success).toBe(false);
    expect(LocalAiDeviceFrameSchema.safeParse(payload).success).toBe(false);
  },
);

it.each([
  {
    kind: 'repository-connection',
    request: { action: 'status', accessToken: 'secret' },
    runtime: { git: null, github: null },
  },
  {
    kind: 'repository-connection',
    request: { action: 'status' },
    runtime: { git: 'git', github: null },
  },
  {
    kind: 'repository-connection-result',
    result: {
      status: 'connected',
      account: { id: 1, login: 'designer' },
      accessToken: 'secret',
    },
  },
  {
    kind: 'repository-connection-result',
    result: {
      status: 'pending',
      authorization: {
        id: 'login',
        userCode: 'ABCD-EFGH',
        verificationUri: 'https://evil.example/device',
      },
    },
  },
  { kind: 'repository-connection-error', code: 'raw secret-bearing stderr' },
])(
  'rejects malformed or credential-bearing repository frames: $kind',
  (payload) => {
    expect(
      LocalAiHelperEnvelopeSchema.safeParse({
        version: 1,
        requestId: 'repository',
        sequence: 0,
        payload,
      }).success,
    ).toBe(false);
  },
);
