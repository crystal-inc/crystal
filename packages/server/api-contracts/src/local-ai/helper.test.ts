import { expect, it } from 'vitest';
import {
  AgentCodeProjectInputSchema,
  CodeProjectInputSchema,
  CodeProjectResultSchema,
} from './code-project';
import {
  LOCAL_AI_LIMITS,
  LocalAiDeviceFrameSchema,
  LocalAiEnvelopeSchema,
} from './execution';
import {
  LOCAL_AGENT_LIMITS,
  LocalAgentEditorRequestSchema,
  LocalAgentEditorResultSchema,
  LocalAiHelperEnvelopeSchema,
  base64DecodedBytes,
  exceedsLocalAgentLimit,
  localAiHelperFrameBytes,
  localAgentUpdateParts,
  createLocalAgentUpdateAssembler,
} from './helper';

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

it('accepts explicit folder connections only on the local helper', () => {
  const input = { action: 'connect_folder', directory: '/projects/site' };
  const workspaceId = 'document';
  const operationId = 'connect';
  expect(
    LocalAiHelperEnvelopeSchema.safeParse({
      version: 1,
      requestId: operationId,
      sequence: 0,
      payload: { kind: 'code-project', workspaceId, operationId, input },
    }).success,
  ).toBe(true);
  expect(CodeProjectInputSchema.safeParse(input).success).toBe(false);
  const legacy = { ...input, action: 'attach' };
  expect(CodeProjectInputSchema.safeParse(legacy).success).toBe(true);
  expect(AgentCodeProjectInputSchema.safeParse(legacy).success).toBe(false);
  expect(
    CodeProjectInputSchema.safeParse({
      action: 'refresh_repository',
      projectId: 'project',
    }).success,
  ).toBe(true);
  expect(
    CodeProjectResultSchema.safeParse({
      projects: [
        {
          id: 'project',
          name: 'Site',
          directory: '/projects/site',
          repositoryUrl: 'https://github.com/example/site',
        },
      ],
    }).success,
  ).toBe(true);
});

it('accepts project import names only when the optional list is nonempty', () => {
  const projects = { projects: [] };
  expect(CodeProjectResultSchema.parse(projects)).toEqual(projects);
  expect(
    CodeProjectResultSchema.parse({
      ...projects,
      importingProjects: ['crystal-landing'],
    }),
  ).toEqual({ ...projects, importingProjects: ['crystal-landing'] });
  expect(
    CodeProjectResultSchema.safeParse({ ...projects, importingProjects: [] })
      .success,
  ).toBe(false);
});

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
const b64 = (bytes: number) => Buffer.alloc(bytes, 7).toString('base64');

it.each([
  { kind: 'agent-rpc', method: 'POST', path: '/agent/listSessions', headers: { 'content-type': 'application/json' }, body: b64(16) },
  { kind: 'agent-rpc', method: 'GET', path: '/agent/events?data=%7B%7D', headers: {}, body: '' },
  { kind: 'agent-rpc-head', status: 200, headers: { 'content-type': 'text/event-stream' } },
  { kind: 'agent-rpc-chunk', data: b64(1024) },
  { kind: 'agent-rpc-end' },
  { kind: 'agent-rpc-cancel', requestId: 'rpc-1' },
  { kind: 'document-open', documentId: 'doc-1', snapshot: b64(32) },
  { kind: 'document-update', documentId: 'doc-1', update: b64(8) },
  { kind: 'document-close', documentId: 'doc-1' },
  { kind: 'document-subscribe' },
  { kind: 'document-agent-update', documentId: 'doc-1', update: b64(8) },
  { kind: 'document-subscription-end' },
  { kind: 'document-resync-required', documentId: 'doc-1' },
  { kind: 'error', code: 'TOO_LARGE' },
  { kind: 'error', code: 'NOT_OPEN' },
  { kind: 'document-update', documentId: 'doc-1', update: b64(8), part: { id: 'u-1', index: 1, count: 3 } },
  { kind: 'document-agent-update', documentId: 'doc-1', update: b64(8), part: { id: 'a-1', index: 0, count: 2 } },
  { kind: 'document-sync', documentId: 'doc-1', stateVector: b64(12) },
  { kind: 'document-sync-result', stateVector: b64(12) },
])('round-trips the local agent payload $kind', (payload) => {
  const frame = { version: 1, requestId: 'agent', sequence: 3, payload };
  const parsed = LocalAiHelperEnvelopeSchema.safeParse(frame);
  expect(parsed.success).toBe(true);
  expect(parsed.data).toEqual(frame);
  expect(JSON.parse(JSON.stringify(parsed.data))).toEqual(frame);
});

it.each([
  { kind: 'agent-rpc', method: 'POST', path: 'agent/listSessions', headers: {}, body: '' },
  { kind: 'agent-rpc', method: 'TRACE', path: '/agent/listSessions', headers: {}, body: '' },
  { kind: 'agent-rpc', method: 'POST', path: '/agent', headers: {}, body: 'not base64!' },
  { kind: 'document-open', documentId: 'doc-1', snapshot: '' },
  { kind: 'document-update', documentId: 'doc-1', update: 'abc' },
  { kind: 'document-close', documentId: '' },
  { kind: 'agent-rpc-chunk', data: b64(LOCAL_AGENT_LIMITS.chunkBytes + 1) },
  { kind: 'document-subscribe', extra: true },
  { kind: 'document-update', documentId: 'doc-1', update: b64(8), part: { id: 'u', index: 3, count: 3 } },
  { kind: 'document-update', documentId: 'doc-1', update: b64(8), part: { id: 'u', index: 0, count: 1 } },
  { kind: 'document-sync', documentId: 'doc-1', stateVector: '' },
  { kind: 'document-sync', documentId: 'doc-1', stateVector: b64(LOCAL_AGENT_LIMITS.stateVectorBytes + 3) },
])('rejects a malformed local agent payload %#', (payload) => {
  const frame = { version: 1, requestId: 'agent', sequence: 0, payload };
  expect(LocalAiHelperEnvelopeSchema.safeParse(frame).success).toBe(false);
});

it('measures decoded base64 sizes against the local agent limits', () => {
  expect(LOCAL_AGENT_LIMITS).toMatchObject({
    documentBytes: 128 * 1024 * 1024,
    updateBytes: 16 * 1024 * 1024,
  });
  for (const size of [0, 1, 2, 3, 4, 5, 1000])
    expect(base64DecodedBytes(b64(size))).toBe(size);
  expect(exceedsLocalAgentLimit({ kind: 'document-update', documentId: 'd', update: b64(LOCAL_AGENT_LIMITS.updateBytes) })).toBe(false);
  expect(exceedsLocalAgentLimit({ kind: 'document-update', documentId: 'd', update: b64(LOCAL_AGENT_LIMITS.updateBytes + 1) })).toBe(true);
  expect(exceedsLocalAgentLimit({ kind: 'document-open', documentId: 'd', snapshot: b64(LOCAL_AGENT_LIMITS.updateBytes + 1) })).toBe(false);
  expect(exceedsLocalAgentLimit({ kind: 'agent-rpc', method: 'POST', path: '/a', headers: {}, body: b64(16) })).toBe(false);
});

it('admits document frames beyond the execution envelope so the helper can answer TOO_LARGE', () => {
  const header = { version: 1, requestId: 'open', sequence: 0 };
  // 40 MiB decoded encodes past the 48 MiB execution envelope.
  const snapshot = { ...header, payload: { kind: 'document-open', documentId: 'd', snapshot: b64(40 * 1024 * 1024) } };
  expect(LocalAiHelperEnvelopeSchema.safeParse(snapshot).success).toBe(true);
  const update = { ...header, payload: { kind: 'document-update', documentId: 'd', update: b64(40 * 1024 * 1024) } };
  expect(LocalAiHelperEnvelopeSchema.safeParse(update).success).toBe(true);
  expect(exceedsLocalAgentLimit(update.payload as never)).toBe(true);
  // Every other kind keeps the execution envelope.
  expect(localAiHelperFrameBytes('document-update')).toBe(LOCAL_AGENT_LIMITS.frameBytes);
  expect(localAiHelperFrameBytes('code-project')).toBe(LOCAL_AI_LIMITS.envelopeBytes);
});

it('splits an update into parts no larger than the part size, and reassembles them in order', () => {
  const update = new Uint8Array(10).map((_, index) => index);
  expect(localAgentUpdateParts(update, 4).map((part) => [...part])).toEqual([[0, 1, 2, 3], [4, 5, 6, 7], [8, 9]]);
  expect(localAgentUpdateParts(update, 10)).toEqual([update]);
  const assembler = createLocalAgentUpdateAssembler();
  const parts = localAgentUpdateParts(update, 4);
  expect(assembler.accept('d', { id: 'x', index: 0, count: 3 }, parts[0]!)).toBeNull();
  expect(assembler.accept('d', { id: 'x', index: 1, count: 3 }, parts[1]!)).toBeNull();
  expect([...assembler.accept('d', { id: 'x', index: 2, count: 3 }, parts[2]!)!]).toEqual([...update]);
});

it('drops a partial update another one supersedes, and refuses parts out of order', () => {
  const assembler = createLocalAgentUpdateAssembler();
  expect(assembler.accept('d', { id: 'old', index: 0, count: 2 }, new Uint8Array([1]))).toBeNull();
  // A new update for the document replaces the unfinished one.
  expect(assembler.accept('d', { id: 'new', index: 0, count: 2 }, new Uint8Array([2]))).toBeNull();
  expect(() => assembler.accept('d', { id: 'old', index: 1, count: 2 }, new Uint8Array([3]))).toThrow('LOCAL_AGENT_UPDATE_PART_ORDER');
  expect(() => assembler.accept('e', { id: 'z', index: 1, count: 2 }, new Uint8Array([3]))).toThrow('LOCAL_AGENT_UPDATE_PART_ORDER');
  expect([...assembler.accept('d', { id: 'new', index: 1, count: 2 }, new Uint8Array([4]))!]).toEqual([2, 4]);
  assembler.forget('d');
});

const editorHeader = { version: 1, requestId: 'control', sequence: 0 };
const editorToken = '2b1f3c52-6f0e-4a54-8d4b-0f6a6b1e9a11';
const renderRequest = {
  op: 'render',
  documentId: 'd',
  crystal: '<Page/>',
  rootIds: ['a'],
  maxEdgePx: 1024,
  maxScale: 2,
  background: '#ffffff',
} as const;
const rect = { x: 0, y: 0, width: 10, height: 10 };
const renderOk = {
  op: 'render',
  ok: true,
  pngBase64: 'AAAA',
  width: 10,
  height: 10,
  scale: 1,
  bounds: rect,
  roots: [{ id: 'a', bounds: rect, pixels: rect }],
  unpaintedRoots: [],
  geometry: [['a', { ...rect, rotation: 0 }]],
  geometryChangedIds: [],
  fontSubstitutions: [
    {
      requested: { family: 'A', weight: 400, italic: false },
      used: { family: 'B', weight: 400, italic: false },
      reason: 'unknown-family',
    },
  ],
  missingImages: [],
  diagnostics: [],
} as const;

it('accepts editor requests and responses on the helper transport', () => {
  const frame = (payload: unknown) => LocalAiHelperEnvelopeSchema.safeParse({ ...editorHeader, payload });
  expect(
    frame({
      kind: 'editor-request',
      requestToken: editorToken,
      request: { op: 'geometry', documentId: 'd', crystal: '<Page/>', rootIds: ['a'] },
    }).success,
  ).toBe(true);
  expect(frame({ kind: 'editor-request', requestToken: editorToken, request: renderRequest }).success).toBe(true);
  expect(frame({ kind: 'editor-request', requestToken: editorToken, ownerId: 'raw-turn-id', request: renderRequest }).success).toBe(true);
  expect(frame({ kind: 'editor-response', requestToken: editorToken, result: null, error: { code: 'busy', detail: 'too many requests for this agent' } }).success).toBe(true);
  for (const code of ['image-search-unavailable', 'image-search-rate-limited', 'image-search-failed'])
    expect(frame({ kind: 'editor-response', requestToken: editorToken, result: null, error: { code, detail: 'Photo search is unavailable.' } }).success).toBe(true);
  expect(
    frame({
      kind: 'editor-response',
      requestToken: editorToken,
      result: {
        op: 'geometry',
        boxes: [['a', { x: 0, y: 0, width: 1, height: 1, rotation: 0, skew: 0, flipHorizontal: false }]],
        textExtents: [['t', { width: 1, height: 2 }]],
        substitutedFontIds: [],
        diagnostics: [],
      },
      error: null,
    }).success,
  ).toBe(true);
  expect(frame({ kind: 'editor-response', requestToken: editorToken, result: renderOk, error: null }).success).toBe(true);
  expect(
    frame({
      kind: 'editor-response',
      requestToken: editorToken,
      result: { op: 'render', ok: false, reason: 'busy', detail: 'x' },
      error: null,
    }).success,
  ).toBe(true);
  expect(
    frame({ kind: 'editor-response', requestToken: editorToken, result: null, error: { code: 'timeout', detail: 'x' } })
      .success,
  ).toBe(true);
});

it('rejects out-of-range editor requests and ambiguous responses', () => {
  const frame = (payload: unknown) => LocalAiHelperEnvelopeSchema.safeParse({ ...editorHeader, payload });
  const request = (r: object) => frame({ kind: 'editor-request', requestToken: editorToken, request: r });
  expect(request({ ...renderRequest, maxEdgePx: 5000 }).success).toBe(false);
  expect(request({ ...renderRequest, maxEdgePx: 63 }).success).toBe(false);
  expect(request({ ...renderRequest, maxScale: 0 }).success).toBe(false);
  expect(request({ ...renderRequest, maxScale: 5 }).success).toBe(false);
  expect(request({ ...renderRequest, background: 'red' }).success).toBe(false);
  expect(request({ op: 'geometry', documentId: 'd', crystal: '', rootIds: Array(2001).fill('a') }).success).toBe(false);
  const error = { code: 'failed', detail: 'x' };
  expect(frame({ kind: 'editor-response', requestToken: editorToken, result: renderOk, error }).success).toBe(false);
  expect(frame({ kind: 'editor-response', requestToken: editorToken, result: null, error: null }).success).toBe(false);
});

it('bounds an editor response by editorResponseBytes and a request by documentBytes', () => {
  expect(LOCAL_AGENT_LIMITS.editorResponseBytes).toBe(24 * 1024 * 1024);
  expect(localAiHelperFrameBytes('editor-request')).toBe(LOCAL_AGENT_LIMITS.frameBytes);
  expect(localAiHelperFrameBytes('editor-response')).toBe(LOCAL_AGENT_LIMITS.frameBytes);
  const big = (bytes: number) => 'A'.repeat(Math.ceil(bytes / 3) * 4);
  const response = (pngBase64: string) =>
    LocalAiHelperEnvelopeSchema.safeParse({
      ...editorHeader,
      payload: {
        kind: 'editor-response',
        requestToken: editorToken,
        result: { ...renderOk, pngBase64 },
        error: null,
      },
    });
  expect(response(big(20 * 1024 * 1024)).success).toBe(true);
  expect(response(big(25 * 1024 * 1024)).success).toBe(false);
});

it('bounds native capture references, images, warnings and decoded total size', async () => {
  const { LocalAgentCaptureResultSchema, LOCAL_AGENT_CAPTURE_LIMITS } =
    await import('./helper');
  const result = {
    op: 'capture-page',
    crystal: '<Crystal />',
    screenshot: { mediaType: 'image/png', base64: 'aGVsbG8=' },
    warnings: [],
  };
  expect(LocalAgentCaptureResultSchema.safeParse(result).success).toBe(true);
  expect(
    LocalAgentCaptureResultSchema.safeParse({
      ...result,
      crystal: 'x'.repeat(LOCAL_AGENT_CAPTURE_LIMITS.crystalChars + 1),
    }).success,
  ).toBe(false);
  expect(
    LocalAgentCaptureResultSchema.safeParse({
      ...result,
      warnings: ['x'.repeat(513)],
    }).success,
  ).toBe(false);
  expect(
    LocalAgentCaptureResultSchema.safeParse({
      ...result,
      warnings: Array(11).fill('x'),
    }).success,
  ).toBe(false);
  expect(
    LocalAgentCaptureResultSchema.safeParse({
      ...result,
      screenshot: {
        mediaType: 'image/png',
        base64: b64(LOCAL_AGENT_CAPTURE_LIMITS.screenshotBytes + 1),
      },
    }).success,
  ).toBe(false);
  expect(
    LocalAgentCaptureResultSchema.safeParse({
      ...result,
      crystal: '漢'.repeat(LOCAL_AGENT_CAPTURE_LIMITS.crystalChars),
      screenshot: { mediaType: 'image/png', base64: b64(1) },
    }).success,
  ).toBe(false);
});

it('keeps cancellation frames strict and confined to helper transport', () => {
  const frame = {
    version: 1,
    requestId: 'sub',
    sequence: 0,
    payload: { kind: 'editor-request-cancel', requestToken: 'token' },
  };
  expect(LocalAiHelperEnvelopeSchema.safeParse(frame).success).toBe(true);
  expect(
    LocalAiHelperEnvelopeSchema.safeParse({
      ...frame,
      payload: { ...frame.payload, documentId: 'extra' },
    }).success,
  ).toBe(false);
  expect(LocalAiEnvelopeSchema.safeParse(frame).success).toBe(false);
});

it('carries a capture result through the editor-response envelope', () => {
  expect(LocalAiHelperEnvelopeSchema.safeParse({ version: 1, requestId: 'sub', sequence: 0, payload: { kind: 'editor-response', requestToken: 'capture-token', result: { op: 'capture-page', crystal: '<Crystal />', screenshot: { mediaType: 'image/png', base64: 'aGVsbG8=' }, warnings: [] }, error: null } }).success).toBe(true);
});

it('validates local browser and project preview editor requests and results strictly', () => {
  const browser = {
    op: 'browser',
    documentId: 'doc',
    input: { action: 'open', url: 'https://example.com' },
    operationId: 'op',
  };
  expect(LocalAgentEditorRequestSchema.safeParse(browser).success).toBe(true);
  expect(
    LocalAgentEditorRequestSchema.safeParse({ ...browser, operationId: '' })
      .success,
  ).toBe(false);
  expect(
    LocalAgentEditorRequestSchema.safeParse({
      ...browser,
      input: { action: 'exec' },
    }).success,
  ).toBe(false);
  expect(
    LocalAgentEditorResultSchema.safeParse({
      op: 'browser',
      execution: { result: { views: [] } },
    }).success,
  ).toBe(true);
  expect(
    LocalAgentEditorResultSchema.safeParse({ op: 'browser', execution: {} })
      .success,
  ).toBe(false);
  const project = {
    id: 'p',
    name: 'Preview',
    directory: '/tmp/project',
    status: 'ready',
    workspaceId: 'doc',
  };
  expect(
    LocalAgentEditorRequestSchema.safeParse({
      op: 'project-preview',
      documentId: 'doc',
      project,
    }).success,
  ).toBe(true);
  expect(
    LocalAgentEditorRequestSchema.safeParse({
      op: 'project-preview',
      documentId: 'doc',
      project: { ...project, invalid: true },
    }).success,
  ).toBe(false);
  expect(
    LocalAgentEditorResultSchema.safeParse({
      op: 'project-preview',
      opened: true,
    }).success,
  ).toBe(true);
  expect(
    LocalAgentEditorResultSchema.safeParse({
      op: 'project-preview',
      opened: false,
    }).success,
  ).toBe(false);
});

it('carries the programs a render could not draw, bounded', () => {
  const parse = (programsNotDrawn?: unknown) =>
    LocalAgentEditorResultSchema.safeParse(
      programsNotDrawn === undefined ? renderOk : { ...renderOk, programsNotDrawn },
    ).success;
  expect(parse()).toBe(true);
  expect(parse([{ programId: 'wave', reason: 'error: 1: oops' }])).toBe(true);
  expect(parse([{ programId: 'wave', reason: 'r'.repeat(500) }])).toBe(true);
  expect(parse([{ programId: 'wave', reason: 'r'.repeat(501) }])).toBe(false);
  expect(parse([{ programId: '', reason: 'x' }])).toBe(false);
  expect(parse([{ programId: 'wave', reason: 'x', extra: 1 }])).toBe(false);
});
