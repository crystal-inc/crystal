import {
  decodeRasterExportGeometry,
  EXPORT_FORMAT_CODE,
} from '@repo/renderer/render-core/readback/ExportChannel';
import type { CandidateRendererIdentityV1 } from '@repo/renderer';
import type { ProgramRenderMessage } from '@repo/renderer/render-core/channels/scenePrograms';

/**
 * The detached command wire ships lockstep with its Rust Tauri implementation.
 * Raw payloads intentionally carry no compatibility prefix: changing this
 * schema requires updating both halves and the shared fixture in one build.
 */
export const DETACHED_RENDERER_WIRE_VERSION = 2 as const;

export const DETACHED_RENDERER_COMMANDS = Object.freeze({
  createSession: 'detached_renderer_create_session',
  destroySession: 'detached_renderer_destroy_session',
  registerFont: 'detached_renderer_register_font',
  registerAssetRgba: 'detached_renderer_register_asset_rgba',
  registerProgram: 'detached_renderer_register_program',
  sealResources: 'detached_renderer_seal_resources',
  resizeSurface: 'detached_renderer_resize_surface',
  setViewport: 'detached_renderer_set_viewport',
  setBackground: 'detached_renderer_set_background',
  applyDeltas: 'detached_renderer_apply_deltas',
  nodeExportGeometry: 'detached_renderer_node_export_geometry',
  waitUntilFull: 'detached_renderer_wait_until_full',
  exportNode: 'detached_renderer_export_node',
  exportNodePdf: 'detached_renderer_export_node_pdf',
  exportSelection: 'detached_renderer_export_selection',
} as const);

export const DETACHED_RENDERER_INVALID_PAYLOAD =
  'detached-renderer: invalid-payload';

export const DETACHED_RENDERER_ERRORS = Object.freeze({
  invalidPayload: DETACHED_RENDERER_INVALID_PAYLOAD,
  hostDead: 'detached-renderer: host-dead',
  cancelled: 'detached-renderer: cancelled',
  backgroundUnready: 'detached-renderer: background-unready',
  invalidDrivePolicy: 'detached-renderer: invalid-drive-policy',
  sessionCap: 'detached-renderer: session-cap',
  unknownSession: 'detached-renderer: unknown-session',
  resourceBusy: 'detached-renderer: resource-busy',
  limit: 'detached-renderer: limit',
  localAllocation: 'detached-renderer: local-allocation',
  shutdown: 'detached-renderer: shutdown',
});

export const DETACHED_RENDERER_LIMITS = Object.freeze({
  combinedResourceEntries: 512,
  aggregateFontBytes: 67_108_864,
  aggregateRgbaPixels: 64_000_000,
  deltaRecords: 10_000,
  maxFrames: 240,
  maxWallTimeMs: 30_000,
  surfaceDimension: 8_192,
  surfacePixels: 64_000_000,
  viewportScale: 8,
  exportQuality: 100,
  /**
   * A viewport's WORLD size, which is not a surface: the surface it is drawn
   * on is `ceil(world × scale)` device pixels, bounded below by
   * `surfaceDimension` / `surfacePixels`. A tall page is drawn at a smaller
   * scale rather than refused. Mirrors `CANDIDATE_RENDER_LIMITS.maxWorldDimension`.
   */
  viewportWorldDimension: 1_048_576,
});

function invalidPayload(): never {
  throw new Error(DETACHED_RENDERER_INVALID_PAYLOAD);
}

function validU32(value: number): boolean {
  return Number.isInteger(value) && value >= 0 && value <= 0xffff_ffff;
}

function assertU32(value: number): void {
  if (!validU32(value)) invalidPayload();
}

function asObject(
  value: unknown,
  description: string,
): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`Detached native ${description} must be an object.`);
  }
  return value as Record<string, unknown>;
}

function assertOwnKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
  description: string,
): void {
  const actual = Object.keys(value).sort();
  const sortedExpected = [...expected].sort();
  if (
    actual.length !== sortedExpected.length ||
    actual.some((key, index) => key !== sortedExpected[index])
  ) {
    throw new Error(`Detached native ${description} has invalid fields.`);
  }
}

export function parseDetachedSessionId(value: string): bigint {
  if (!/^[1-9][0-9]*$/.test(value)) invalidPayload();
  let parsed: bigint;
  try {
    parsed = BigInt(value);
  } catch {
    invalidPayload();
  }
  if (parsed <= 0n || parsed > 0xffff_ffff_ffff_ffffn) invalidPayload();
  // Decimal session ids above JS's exact integer range are required. Reject only
  // values that are unsafe when supplied as numbers elsewhere, never here.
  return parsed;
}

export function buildCreateSessionRequest(): Readonly<Record<string, never>> {
  return Object.freeze({});
}

export function buildSessionRequest(sessionId: string): Readonly<{
  sessionId: string;
}> {
  parseDetachedSessionId(sessionId);
  return Object.freeze({ sessionId });
}

export function buildResizeSurfaceRequest(
  sessionId: string,
  width: number,
  height: number,
): Readonly<{ sessionId: string; width: number; height: number }> {
  parseDetachedSessionId(sessionId);
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width <= 0 ||
    height <= 0 ||
    width > DETACHED_RENDERER_LIMITS.surfaceDimension ||
    height > DETACHED_RENDERER_LIMITS.surfaceDimension ||
    width * height > DETACHED_RENDERER_LIMITS.surfacePixels
  ) {
    invalidPayload();
  }
  return Object.freeze({ sessionId, width, height });
}

/**
 * The device-pixel surface a viewport is drawn on: `ceil(world × scale)` per
 * axis, computed in f32 because that is how the Tauri half receives the
 * viewport and checks it against the surface it was resized to. In f64,
 * 800 × 0.15 is 120; in f32 it is 120.00001, so the surface is 121.
 */
export function detachedViewportDeviceSize(viewport: {
  readonly width: number;
  readonly height: number;
  readonly scale: number;
}): { width: number; height: number } {
  const scale = Math.fround(viewport.scale);
  return {
    width: Math.ceil(Math.fround(Math.fround(viewport.width) * scale)),
    height: Math.ceil(Math.fround(Math.fround(viewport.height) * scale)),
  };
}

export function buildViewportRequest(input: {
  readonly sessionId: string;
  readonly x: number;
  readonly y: number;
  readonly scale: number;
  readonly width: number;
  readonly height: number;
  readonly dpr: number;
}): Readonly<typeof input> {
  parseDetachedSessionId(input.sessionId);
  if (
    input.x !== 0 ||
    input.y !== 0 ||
    input.dpr !== 1 ||
    !Number.isFinite(input.scale) ||
    !Number.isFinite(input.width) ||
    !Number.isFinite(input.height) ||
    input.scale <= 0 ||
    input.scale > DETACHED_RENDERER_LIMITS.viewportScale ||
    input.width <= 0 ||
    input.height <= 0 ||
    input.width > DETACHED_RENDERER_LIMITS.viewportWorldDimension ||
    input.height > DETACHED_RENDERER_LIMITS.viewportWorldDimension
  ) {
    invalidPayload();
  }
  const device = detachedViewportDeviceSize(input);
  if (
    !Number.isSafeInteger(device.width) ||
    !Number.isSafeInteger(device.height) ||
    device.width > DETACHED_RENDERER_LIMITS.surfaceDimension ||
    device.height > DETACHED_RENDERER_LIMITS.surfaceDimension ||
    device.width * device.height > DETACHED_RENDERER_LIMITS.surfacePixels
  ) {
    invalidPayload();
  }
  return Object.freeze({ ...input });
}

export function buildBackgroundRequest(
  sessionId: string,
  bgColor: number,
  dotColor: number,
  pattern: number,
): Readonly<{
  sessionId: string;
  bgColor: number;
  dotColor: number;
  pattern: number;
}> {
  parseDetachedSessionId(sessionId);
  if (bgColor !== 0 || dotColor !== 0 || pattern !== 1) invalidPayload();
  return Object.freeze({ sessionId, bgColor, dotColor, pattern });
}

export function buildGeometryRequest(input: {
  readonly sessionId: string;
  readonly id: number;
  readonly scale: number;
  readonly contentsOnly: boolean;
}): Readonly<typeof input> {
  parseDetachedSessionId(input.sessionId);
  assertU32(input.id);
  if (
    !Number.isFinite(input.scale) ||
    input.scale <= 0 ||
    input.scale > DETACHED_RENDERER_LIMITS.viewportScale ||
    typeof input.contentsOnly !== 'boolean'
  ) {
    invalidPayload();
  }
  return Object.freeze({ ...input });
}

export function buildWaitRequest(
  sessionId: string,
  maxFrames: number,
  maxWallTimeMs: number,
): Readonly<{
  sessionId: string;
  maxFrames: number;
  maxWallTimeMs: number;
}> {
  parseDetachedSessionId(sessionId);
  if (
    !Number.isSafeInteger(maxFrames) ||
    maxFrames <= 0 ||
    maxFrames > DETACHED_RENDERER_LIMITS.maxFrames ||
    !Number.isFinite(maxWallTimeMs) ||
    maxWallTimeMs <= 0 ||
    maxWallTimeMs > DETACHED_RENDERER_LIMITS.maxWallTimeMs
  ) {
    invalidPayload();
  }
  return Object.freeze({ sessionId, maxFrames, maxWallTimeMs });
}

/** render-core's raster format codes a detached node export accepts: PNG and JPG. */
const DETACHED_RASTER_FORMATS: ReadonlySet<number> = new Set([
  EXPORT_FORMAT_CODE.png,
  EXPORT_FORMAT_CODE.jpg,
]);

export function buildExportRequest(input: {
  readonly sessionId: string;
  readonly id: number;
  readonly scale: number;
  readonly format: number;
  readonly quality: number;
  readonly contentsOnly: boolean;
}): Readonly<typeof input> {
  buildGeometryRequest(input);
  if (
    !DETACHED_RASTER_FORMATS.has(input.format) ||
    !Number.isSafeInteger(input.quality) ||
    input.quality <= 0 ||
    input.quality > DETACHED_RENDERER_LIMITS.exportQuality
  ) {
    invalidPayload();
  }
  return Object.freeze({ ...input });
}

/** A node of a settled session as a vector PDF; the scale does not apply to it. */
export function buildPdfExportRequest(input: {
  readonly sessionId: string;
  readonly id: number;
  readonly contentsOnly: boolean;
}): Readonly<typeof input> {
  parseDetachedSessionId(input.sessionId);
  assertU32(input.id);
  if (typeof input.contentsOnly !== 'boolean') invalidPayload();
  return Object.freeze({ ...input });
}

export function buildSelectionExportRequest(input: {
  readonly sessionId: string;
  readonly nodeIds: readonly number[];
  readonly scale: number;
  readonly format: number;
  readonly quality: number;
  readonly contentsOnly: boolean;
}): Readonly<typeof input> {
  if (
    !Array.isArray(input.nodeIds) ||
    input.nodeIds.length === 0 ||
    input.nodeIds.length > 32
  )
    invalidPayload();
  const nodeIds = [...input.nodeIds];
  if (new Set(nodeIds).size !== nodeIds.length) invalidPayload();
  for (const id of nodeIds)
    buildExportRequest({
      sessionId: input.sessionId,
      id,
      scale: input.scale,
      format: input.format,
      quality: input.quality,
      contentsOnly: input.contentsOnly,
    });
  return Object.freeze({ ...input, nodeIds: Object.freeze(nodeIds) });
}

export function parseDetachedCreateResponse(value: unknown): Readonly<{
  sessionId: string;
  renderer: CandidateRendererIdentityV1;
}> {
  const response = asObject(value, 'create response');
  assertOwnKeys(response, ['sessionId', 'renderer'], 'create response');
  if (typeof response.sessionId !== 'string') {
    throw new Error(
      'Detached native create response has an invalid session id.',
    );
  }
  parseDetachedSessionId(response.sessionId);
  const identity = asObject(response.renderer, 'renderer identity');
  assertOwnKeys(
    identity,
    ['rendererId', 'buildId', 'backend', 'colorProfile'],
    'renderer identity',
  );
  if (
    identity.rendererId !== 'render-core' ||
    typeof identity.buildId !== 'string' ||
    !/^sha256:[a-f0-9]{64}$/.test(identity.buildId) ||
    identity.backend !== 'metal-offscreen' ||
    identity.colorProfile !== 'srgb'
  ) {
    throw new Error('Detached native renderer identity is invalid.');
  }
  return Object.freeze({
    sessionId: response.sessionId,
    renderer: Object.freeze({
      rendererId: identity.rendererId,
      buildId: identity.buildId,
      backend: identity.backend,
      colorProfile: identity.colorProfile,
    }),
  });
}

export function extractDetachedSessionId(value: unknown): string | null {
  try {
    const response = asObject(value, 'late create response');
    if (typeof response.sessionId !== 'string') return null;
    parseDetachedSessionId(response.sessionId);
    return response.sessionId;
  } catch {
    return null;
  }
}

export function validateDetachedDestroyResponse(value: unknown): void {
  const response = asObject(value, 'destroy response');
  assertOwnKeys(response, ['destroyed'], 'destroy response');
  if (typeof response.destroyed !== 'boolean') {
    throw new Error('Detached native destroy response is invalid.');
  }
}

export function validateDetachedUnitResponse(
  value: unknown,
  description: string,
): void {
  if (value !== null && value !== undefined) {
    throw new Error(
      `Detached native ${description} acknowledgement is invalid.`,
    );
  }
}

/**
 * What render-core did with one program definition: `refused` carries why
 * (`detached_renderer_register_program`'s `ProgramRegistrationResponse`).
 */
export type DetachedProgramRegistration =
  | { readonly status: 'registered' }
  | { readonly status: 'refused'; readonly reason: string };

export function parseDetachedProgramRegistration(
  value: unknown,
): DetachedProgramRegistration {
  const record = asObject(value, 'program registration');
  assertOwnKeys(record, ['status', 'reason'], 'program registration');
  if (record.status === 'registered' && record.reason === null) {
    return Object.freeze({ status: 'registered' });
  }
  if (
    record.status === 'refused' &&
    typeof record.reason === 'string' &&
    record.reason.length > 0
  ) {
    return Object.freeze({ status: 'refused', reason: record.reason });
  }
  throw new Error('Detached native program registration is invalid.');
}

export function validateDetachedApplyStatus(value: unknown): void {
  if (value !== 0) {
    throw new Error(`Detached native applyDeltas returned ${String(value)}.`);
  }
}

export function parseDetachedGeometryResponse(value: unknown): Readonly<{
  deviceLeft: number;
  deviceTop: number;
  deviceWidth: number;
  deviceHeight: number;
}> | null {
  if (value === null) return null;
  const geometry = asObject(value, 'geometry response');
  assertOwnKeys(
    geometry,
    ['deviceLeft', 'deviceTop', 'deviceWidth', 'deviceHeight'],
    'geometry response',
  );
  const values = [
    geometry.deviceLeft,
    geometry.deviceTop,
    geometry.deviceWidth,
    geometry.deviceHeight,
  ];
  if (
    values.some((entry) => !Number.isSafeInteger(entry)) ||
    (geometry.deviceWidth as number) <= 0 ||
    (geometry.deviceHeight as number) <= 0
  ) {
    throw new Error('Detached native geometry response is invalid.');
  }
  return Object.freeze({
    deviceLeft: geometry.deviceLeft as number,
    deviceTop: geometry.deviceTop as number,
    deviceWidth: geometry.deviceWidth as number,
    deviceHeight: geometry.deviceHeight as number,
  });
}

export function parseDetachedSettleResponse(
  value: unknown,
  maxFrames: number,
  maxWallTimeMs: number,
): Readonly<{
  status: 'full' | 'exhausted';
  frames: number;
  elapsedMs: number;
}> {
  const evidence = asObject(value, 'settle response');
  assertOwnKeys(evidence, ['status', 'frames', 'elapsedMs'], 'settle response');
  if (
    (evidence.status !== 'full' && evidence.status !== 'exhausted') ||
    !Number.isSafeInteger(evidence.frames) ||
    (evidence.frames as number) < 0 ||
    (evidence.frames as number) > maxFrames ||
    !Number.isFinite(evidence.elapsedMs) ||
    (evidence.elapsedMs as number) < 0 ||
    (evidence.elapsedMs as number) > maxWallTimeMs
  ) {
    throw new Error('Detached native settle response is invalid.');
  }
  return Object.freeze({
    status: evidence.status,
    frames: evidence.frames as number,
    elapsedMs: evidence.elapsedMs as number,
  });
}

export function parseDetachedExportResponse(value: unknown) {
  const bytes =
    value instanceof Uint8Array
      ? new Uint8Array(value)
      : value instanceof ArrayBuffer
        ? new Uint8Array(value.slice(0))
        : null;
  if (!bytes || bytes.length <= 16)
    throw new Error('Detached node export is missing its artifact framing.');
  // Older responses are geometry + PNG. A nonempty painter-message block uses a tag that cannot
  // be a PNG signature, keeping the ordinary artifact bytes unchanged when there are no messages.
  let offset = 16;
  let programDiagnostics: ProgramRenderMessage[] | undefined;
  if (
    [0x50, 0x44, 0x49, 0x41].every((byte, index) => bytes[16 + index] === byte)
  ) {
    if (bytes.length < 24) invalidPayload();
    const length = new DataView(
      bytes.buffer,
      bytes.byteOffset,
      bytes.byteLength,
    ).getUint32(20, true);
    offset = 24 + length;
    if (length > 64 * 1024 || offset >= bytes.length) invalidPayload();
    let messages: unknown;
    try {
      messages = JSON.parse(
        new TextDecoder('utf-8', { fatal: true }).decode(
          bytes.subarray(24, offset),
        ),
      );
    } catch {
      invalidPayload();
    }
    if (!Array.isArray(messages) || messages.length > 64) invalidPayload();
    programDiagnostics = messages.map((message) => {
      const entry = asObject(message, 'program diagnostic');
      assertOwnKeys(entry, ['wireId', 'message'], 'program diagnostic');
      if (
        typeof entry.wireId !== 'number' ||
        !validU32(entry.wireId) ||
        typeof entry.message !== 'string'
      )
        invalidPayload();
      return { wireId: entry.wireId, message: entry.message.slice(0, 500) };
    });
  }
  return Object.freeze({
    geometry: decodeRasterExportGeometry(bytes.subarray(0, 16)),
    bytes: bytes.slice(offset),
    ...(programDiagnostics ? { programDiagnostics } : {}),
  });
}

function allocateWithSession(
  sessionId: string,
  headerBytes: number,
  body: Uint8Array,
): {
  bytes: Uint8Array;
  view: DataView;
} {
  if (!Number.isSafeInteger(headerBytes) || headerBytes < 8) invalidPayload();
  const byteLength = headerBytes + body.byteLength;
  if (!Number.isSafeInteger(byteLength)) invalidPayload();
  const bytes = new Uint8Array(byteLength);
  const view = new DataView(bytes.buffer);
  view.setBigUint64(0, parseDetachedSessionId(sessionId), true);
  bytes.set(body, headerBytes);
  return { bytes, view };
}

export function packRegisterFont(input: {
  readonly sessionId: string;
  readonly familyId: number;
  readonly faceId: number;
  readonly weight: number;
  readonly style: number;
  readonly flags: number;
  readonly bytes: Uint8Array;
}): Uint8Array {
  assertU32(input.familyId);
  assertU32(input.faceId);
  if (input.bytes.byteLength === 0) invalidPayload();
  if (
    !Number.isInteger(input.weight) ||
    input.weight < 1 ||
    input.weight > 1_000
  )
    invalidPayload();
  if (input.style !== 0 && input.style !== 1) invalidPayload();
  if (!Number.isInteger(input.flags) || input.flags < 0 || input.flags > 3)
    invalidPayload();
  const packed = allocateWithSession(input.sessionId, 28, input.bytes);
  packed.view.setUint32(8, input.familyId, true);
  packed.view.setUint32(12, input.faceId, true);
  packed.view.setUint32(16, input.weight, true);
  packed.view.setUint32(20, input.style, true);
  packed.view.setUint32(24, input.flags, true);
  return packed.bytes;
}

export function packRegisterAssetRgba(input: {
  readonly sessionId: string;
  readonly id: number;
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
}): Uint8Array {
  assertU32(input.id);
  if (!Number.isInteger(input.width) || input.width <= 0 || input.width > 8_192)
    invalidPayload();
  if (
    !Number.isInteger(input.height) ||
    input.height <= 0 ||
    input.height > 8_192
  )
    invalidPayload();
  const pixels = input.width * input.height;
  if (
    !Number.isSafeInteger(pixels) ||
    pixels > 64_000_000 ||
    input.rgba.byteLength !== pixels * 4
  ) {
    invalidPayload();
  }
  const packed = allocateWithSession(input.sessionId, 20, input.rgba);
  packed.view.setUint32(8, input.id, true);
  packed.view.setUint32(12, input.width, true);
  packed.view.setUint32(16, input.height, true);
  return packed.bytes;
}

/**
 * A program-definition registration payload (the programs contract's byte
 * layout, `encodeProgramDefinition`) behind the session header.
 */
export function packRegisterProgram(
  sessionId: string,
  definition: Uint8Array,
): Uint8Array {
  if (definition.byteLength < 4) invalidPayload();
  return allocateWithSession(sessionId, 8, definition).bytes;
}

export function packApplyDeltas(
  sessionId: string,
  deltas: Uint8Array,
): Uint8Array {
  return allocateWithSession(sessionId, 8, deltas).bytes;
}
