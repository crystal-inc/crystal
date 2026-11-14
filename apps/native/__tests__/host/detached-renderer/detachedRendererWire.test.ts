import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { LocalScene } from '@repo/engine/scene';
import { solidFill } from '@repo/paint';
import { CANDIDATE_RENDER_LIMITS } from '@repo/renderer';
import { DeltaSerializerV2 } from '@repo/renderer/render-core/delta/DeltaSerializerV2';
import {
  buildBackgroundRequest,
  buildCreateSessionRequest,
  buildExportRequest,
  buildSelectionExportRequest,
  buildGeometryRequest,
  buildResizeSurfaceRequest,
  buildSessionRequest,
  buildViewportRequest,
  detachedViewportDeviceSize,
  buildWaitRequest,
  DETACHED_RENDERER_COMMANDS,
  DETACHED_RENDERER_ERRORS,
  DETACHED_RENDERER_INVALID_PAYLOAD,
  DETACHED_RENDERER_LIMITS,
  DETACHED_RENDERER_WIRE_VERSION,
  packApplyDeltas,
  packRegisterAssetRgba,
  packRegisterFont,
  packRegisterProgram,
  parseDetachedProgramRegistration,
  parseDetachedCreateResponse,
  parseDetachedExportResponse,
  parseDetachedGeometryResponse,
  parseDetachedSessionId,
  parseDetachedSettleResponse,
  validateDetachedApplyStatus,
  validateDetachedDestroyResponse,
  validateDetachedUnitResponse,
} from '../../../src/host/detached-renderer/detachedRendererWire';

const fixture = JSON.parse(
  readFileSync(
    resolve(process.cwd(), 'fixtures/detached-renderer-wire-v2.json'),
    'utf8',
  ),
) as {
  version: number;
  commands: string[];
  session: {
    decimal: string;
    littleEndianHex: string;
    invalidDecimal: string[];
  };
  binary: {
    registerFont: {
      headerBytes: number;
      familyId: number;
      faceId: number;
      weight: number;
      style: number;
      flags: number;
      bodyHex: string;
      payloadHex: string;
    };
    registerAssetRgba: {
      headerBytes: number;
      id: number;
      width: number;
      height: number;
      bodyHex: string;
      payloadHex: string;
    };
    applyDeltas: {
      headerBytes: number;
      bodyHex: string;
      payloadHex: string;
      invalidBodyHex: Record<string, string>;
    };
  };
  json: {
    requests: Record<string, Record<string, unknown>>;
    responses: {
      createSession: unknown;
      destroySession: unknown;
      unit: unknown;
      applyDeltas: unknown;
      geometry: unknown;
      geometryMissing: unknown;
      settleFull: unknown;
      settleExhausted: unknown;
      exportNodeHex: string;
      exportNodeWithDiagnosticsHex: string;
    };
  };
  limits: {
    combinedResourceEntries: { accepted: number; rejected: number };
    aggregateFontBytes: { accepted: number; rejected: number };
    aggregateRgbaPixels: { accepted: number; rejected: number };
    deltaRecords: { accepted: number[]; rejected: number[] };
    maxFrames: { accepted: number[]; rejected: number[] };
    maxWallTimeMs: { accepted: number[]; rejected: number[] };
    surfaceDimension: { accepted: number[]; rejected: number[] };
    surfacePixels: { accepted: number; rejected: number };
    viewportScale: { accepted: number[]; rejected: number[] };
    exportQuality: { accepted: number[]; rejected: number[] };
  };
  errors: Record<string, string>;
};

const hex = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

const bytes = (value: string): Uint8Array =>
  Uint8Array.from(
    value.match(/.{2}/g)?.map((pair) => parseInt(pair, 16)) ?? [],
  );

describe('detached renderer wire v2', () => {
  it('pins the lockstep TS and Tauri wire version', () => {
    expect(fixture.version).toBe(DETACHED_RENDERER_WIRE_VERSION);
  });

  it('pins the shared native fixture to the current production delta encoder', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(
      createNode('rect', {
        id: 'shared-wire-rect',
        transform: { x: 10, y: 10, width: 80, height: 60, rotation: 0 },
        fills: {
          fills: [solidFill({ r: 245 / 255, g: 166 / 255, b: 35 / 255, a: 1 })],
        },
      }),
    );
    const serializer = new DeltaSerializerV2(graph, new LocalScene(graph));
    expect(hex(new Uint8Array(serializer.serializeBulk()))).toBe(
      fixture.binary.applyDeltas.bodyHex,
    );
  });

  it('keeps malformed fixture cases on the current delta ABI except the wrong-version case', () => {
    const versionOf = (body: string) => {
      const data = bytes(body);
      return new DataView(data.buffer).getUint16(4, true);
    };
    const currentVersion = versionOf(fixture.binary.applyDeltas.bodyHex);
    for (const [name, body] of Object.entries(
      fixture.binary.applyDeltas.invalidBodyHex,
    )) {
      if (name === 'wrongVersion')
        expect(versionOf(body)).not.toBe(currentVersion);
      else expect(versionOf(body), name).toBe(currentVersion);
    }
  });
  it('keeps distinct font-family and font-face ids in the Metal payload', () => {
    const packed = packRegisterFont({
      sessionId: fixture.session.decimal,
      familyId: 0x11223344,
      faceId: 0x55667788,
      weight: 700,
      style: 1,
      flags: 2,
      bytes: new Uint8Array([0xaa, 0xbb]),
    });
    const view = new DataView(packed.buffer);
    expect(view.getUint32(8, true)).toBe(0x11223344);
    expect(view.getUint32(12, true)).toBe(0x55667788);
    expect(view.getUint32(16, true)).toBe(700);
    expect(view.getUint32(20, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(2);
    expect(packed.slice(28)).toEqual(new Uint8Array([0xaa, 0xbb]));
  });
  it('pins all command names and parses the canonical u64 without number coercion', () => {
    expect(Object.values(DETACHED_RENDERER_COMMANDS)).toEqual(fixture.commands);
    const session = parseDetachedSessionId(fixture.session.decimal);
    expect(session).toBe(0x0102030405060708n);
    const bytes = new Uint8Array(8);
    new DataView(bytes.buffer).setBigUint64(0, session, true);
    expect(hex(bytes)).toBe(fixture.session.littleEndianHex);
    for (const invalid of fixture.session.invalidDecimal) {
      expect(() => parseDetachedSessionId(invalid)).toThrow(
        fixture.errors.invalidPayload,
      );
    }
  });

  it('packs an exact program-definition payload behind the session header', () => {
    const program = fixture.binary.registerProgram;
    expect(program.headerBytes).toBe(8);
    expect(
      hex(packRegisterProgram(fixture.session.decimal, bytes(program.bodyHex))),
    ).toBe(program.payloadHex);
    expect(() =>
      packRegisterProgram(fixture.session.decimal, new Uint8Array(3)),
    ).toThrow(fixture.errors.invalidPayload);
  });

  it('reads a program registration answer exactly', () => {
    const responses = fixture.json.responses;
    expect(
      parseDetachedProgramRegistration(responses.programRegistered),
    ).toEqual({ status: 'registered' });
    expect(parseDetachedProgramRegistration(responses.programRefused)).toEqual({
      status: 'refused',
      reason: responses.programRefused.reason,
    });
    for (const invalid of [
      undefined,
      { status: 'registered' },
      { status: 'registered', reason: 'x' },
      { status: 'refused', reason: '' },
      { status: 'refused', reason: null },
      { status: 'ok', reason: null },
      { status: 'refused', reason: 'x', extra: 1 },
    ]) {
      expect(() => parseDetachedProgramRegistration(invalid)).toThrow();
    }
  });

  it('packs exact little-endian font, RGBA, and delta payloads', () => {
    const font = fixture.binary.registerFont;
    expect(font.headerBytes).toBe(28);
    expect(
      hex(
        packRegisterFont({
          sessionId: fixture.session.decimal,
          familyId: font.familyId,
          faceId: font.faceId,
          weight: font.weight,
          style: font.style,
          flags: font.flags,
          bytes: bytes(font.bodyHex),
        }),
      ),
    ).toBe(font.payloadHex);

    const rgba = fixture.binary.registerAssetRgba;
    expect(rgba.headerBytes).toBe(20);
    expect(
      hex(
        packRegisterAssetRgba({
          sessionId: fixture.session.decimal,
          id: rgba.id,
          width: rgba.width,
          height: rgba.height,
          rgba: bytes(rgba.bodyHex),
        }),
      ),
    ).toBe(rgba.payloadHex);

    const delta = fixture.binary.applyDeltas;
    expect(delta.headerBytes).toBe(8);
    expect(
      hex(packApplyDeltas(fixture.session.decimal, bytes(delta.bodyHex))),
    ).toBe(delta.payloadHex);

    expect(Object.keys(delta.invalidBodyHex).sort()).toEqual([
      'extraFlag',
      'incremental',
      'missingFlag',
      'trailingByte',
      'truncatedBody',
      'truncatedTag',
      'wrongMagic',
      'wrongVersion',
      'zeroRecords',
    ]);
    for (const malformed of Object.values(delta.invalidBodyHex)) {
      expect(
        hex(packApplyDeltas(fixture.session.decimal, bytes(malformed))),
      ).toBe(fixture.session.littleEndianHex + malformed);
    }
  });

  it('pins every scalar request key set and every response shape', () => {
    const expectedRequestKeys = {
      createSession: [],
      destroySession: ['sessionId'],
      sealResources: ['sessionId'],
      resizeSurface: ['height', 'sessionId', 'width'],
      setViewport: ['dpr', 'height', 'scale', 'sessionId', 'width', 'x', 'y'],
      setBackground: ['bgColor', 'dotColor', 'pattern', 'sessionId'],
      nodeExportGeometry: ['contentsOnly', 'id', 'scale', 'sessionId'],
      waitUntilFull: ['maxFrames', 'maxWallTimeMs', 'sessionId'],
      exportSelection: [
        'contentsOnly',
        'format',
        'nodeIds',
        'quality',
        'scale',
        'sessionId',
      ],
      exportNode: [
        'contentsOnly',
        'format',
        'id',
        'quality',
        'scale',
        'sessionId',
      ],
    } as const;
    expect(Object.keys(fixture.json.requests).sort()).toEqual(
      Object.keys(expectedRequestKeys).sort(),
    );
    for (const [name, expected] of Object.entries(expectedRequestKeys)) {
      expect(Object.keys(fixture.json.requests[name]!).sort()).toEqual(
        expected,
      );
    }

    const requests = fixture.json.requests;
    expect(buildCreateSessionRequest()).toEqual(requests.createSession);
    expect(buildSessionRequest(fixture.session.decimal)).toEqual(
      requests.destroySession,
    );
    expect(buildSessionRequest(fixture.session.decimal)).toEqual(
      requests.sealResources,
    );
    expect(buildResizeSurfaceRequest(fixture.session.decimal, 2, 1)).toEqual(
      requests.resizeSurface,
    );
    expect(
      buildViewportRequest({
        sessionId: fixture.session.decimal,
        x: 0,
        y: 0,
        scale: 1,
        width: 2,
        height: 1,
        dpr: 1,
      }),
    ).toEqual(requests.setViewport);
    expect(buildBackgroundRequest(fixture.session.decimal, 0, 0, 1)).toEqual(
      requests.setBackground,
    );
    expect(
      buildGeometryRequest({
        sessionId: fixture.session.decimal,
        id: fixture.binary.registerFont.familyId,
        scale: 1,
        contentsOnly: true,
      }),
    ).toEqual(requests.nodeExportGeometry);
    expect(buildWaitRequest(fixture.session.decimal, 240, 30_000)).toEqual(
      requests.waitUntilFull,
    );
    expect(
      buildExportRequest({
        sessionId: fixture.session.decimal,
        id: fixture.binary.registerFont.familyId,
        scale: 1,
        format: 0,
        quality: 100,
        contentsOnly: true,
      }),
    ).toEqual(requests.exportNode);

    expect(
      parseDetachedCreateResponse(fixture.json.responses.createSession),
    ).toEqual(fixture.json.responses.createSession);
    expect(() =>
      parseDetachedCreateResponse({
        ...(fixture.json.responses.createSession as object),
        extra: true,
      }),
    ).toThrow();
    expect(() =>
      validateDetachedDestroyResponse(fixture.json.responses.destroySession),
    ).not.toThrow();
    expect(() =>
      validateDetachedDestroyResponse({
        ...(fixture.json.responses.destroySession as object),
        extra: true,
      }),
    ).toThrow();
    expect(() =>
      validateDetachedUnitResponse(fixture.json.responses.unit, 'fixture'),
    ).not.toThrow();
    expect(() =>
      validateDetachedApplyStatus(fixture.json.responses.applyDeltas),
    ).not.toThrow();
    expect(
      parseDetachedGeometryResponse(fixture.json.responses.geometry),
    ).toEqual(fixture.json.responses.geometry);
    expect(
      parseDetachedGeometryResponse(fixture.json.responses.geometryMissing),
    ).toBeNull();
    expect(
      parseDetachedSettleResponse(
        fixture.json.responses.settleFull,
        240,
        30_000,
      ),
    ).toEqual(fixture.json.responses.settleFull);
    expect(
      parseDetachedSettleResponse(
        fixture.json.responses.settleExhausted,
        240,
        30_000,
      ),
    ).toEqual(fixture.json.responses.settleExhausted);
    expect(
      parseDetachedExportResponse(bytes(fixture.json.responses.exportNodeHex)),
    ).toEqual({
      bytes: bytes('89504e47'),
      geometry: {
        deviceLeft: -3,
        deviceTop: 7,
        deviceWidth: 21,
        deviceHeight: 9,
      },
    });
  });

  it('decodes optional painter warnings while preserving the PNG artifact and legacy framing', () => {
    expect(
      parseDetachedExportResponse(
        bytes(fixture.json.responses.exportNodeWithDiagnosticsHex),
      ),
    ).toEqual({
      bytes: bytes('89504e47'),
      geometry: {
        deviceLeft: -3,
        deviceTop: 7,
        deviceWidth: 21,
        deviceHeight: 9,
      },
      programDiagnostics: [
        { wireId: 1, message: 'content baked at a lower density' },
      ],
    });
    const invalid = bytes(fixture.json.responses.exportNodeWithDiagnosticsHex);
    new DataView(invalid.buffer).setUint32(20, 100_000, true);
    expect(() => parseDetachedExportResponse(invalid)).toThrow();
  });

  it('pins every JSON-representable limit and stable error', () => {
    expect(fixture.limits).toEqual({
      combinedResourceEntries: { accepted: 512, rejected: 513 },
      aggregateFontBytes: { accepted: 67_108_864, rejected: 67_108_865 },
      aggregateRgbaPixels: { accepted: 64_000_000, rejected: 64_000_001 },
      deltaRecords: { accepted: [1, 10_000], rejected: [0, 10_001] },
      maxFrames: { accepted: [1, 240], rejected: [0, 241] },
      maxWallTimeMs: {
        accepted: [0.000001, 30_000],
        rejected: [-1, 0, 30_000.000001],
      },
      surfaceDimension: { accepted: [1, 8_192], rejected: [0, 8_193] },
      surfacePixels: { accepted: 64_000_000, rejected: 64_000_001 },
      viewportScale: {
        accepted: [0.000001, 8],
        rejected: [-1, 0, 8.000001],
      },
      exportQuality: { accepted: [1, 100], rejected: [0, 101] },
      viewportWorldDimension: {
        accepted: [0.000001, 1_048_576],
        rejected: [0, 1_048_577],
      },
    });
    expect(DETACHED_RENDERER_LIMITS).toEqual({
      combinedResourceEntries: fixture.limits.combinedResourceEntries.accepted,
      aggregateFontBytes: fixture.limits.aggregateFontBytes.accepted,
      aggregateRgbaPixels: fixture.limits.aggregateRgbaPixels.accepted,
      deltaRecords: fixture.limits.deltaRecords.accepted[1],
      maxFrames: fixture.limits.maxFrames.accepted[1],
      maxWallTimeMs: fixture.limits.maxWallTimeMs.accepted[1],
      surfaceDimension: fixture.limits.surfaceDimension.accepted[1],
      surfacePixels: fixture.limits.surfacePixels.accepted,
      viewportScale: fixture.limits.viewportScale.accepted[1],
      exportQuality: fixture.limits.exportQuality.accepted[1],
      viewportWorldDimension: fixture.limits.viewportWorldDimension.accepted[1],
    });
    expect(fixture.errors).toEqual(DETACHED_RENDERER_ERRORS);

    for (const maxFrames of fixture.limits.maxFrames.rejected) {
      expect(() =>
        buildWaitRequest(fixture.session.decimal, maxFrames, 1),
      ).toThrow(DETACHED_RENDERER_INVALID_PAYLOAD);
    }
    for (const maxWallTimeMs of fixture.limits.maxWallTimeMs.rejected) {
      expect(() =>
        buildWaitRequest(fixture.session.decimal, 1, maxWallTimeMs),
      ).toThrow(DETACHED_RENDERER_INVALID_PAYLOAD);
    }
    for (const dimension of fixture.limits.surfaceDimension.rejected) {
      expect(() =>
        buildResizeSurfaceRequest(fixture.session.decimal, dimension, 1),
      ).toThrow(DETACHED_RENDERER_INVALID_PAYLOAD);
    }
    for (const scale of fixture.limits.viewportScale.rejected) {
      expect(() =>
        buildViewportRequest({
          sessionId: fixture.session.decimal,
          x: 0,
          y: 0,
          scale,
          width: 1,
          height: 1,
          dpr: 1,
        }),
      ).toThrow(DETACHED_RENDERER_INVALID_PAYLOAD);
    }
    for (const quality of fixture.limits.exportQuality.rejected) {
      expect(() =>
        buildExportRequest({
          sessionId: fixture.session.decimal,
          id: 1,
          scale: 1,
          format: 0,
          quality,
          contentsOnly: true,
        }),
      ).toThrow(DETACHED_RENDERER_INVALID_PAYLOAD);
    }
  });

  it('bounds a viewport by its device pixels, and its world size only by the world limit', () => {
    const viewport = (width: number, height: number, scale: number) => ({
      sessionId: fixture.session.decimal,
      x: 0,
      y: 0,
      scale,
      width,
      height,
      dpr: 1,
    });
    expect(DETACHED_RENDERER_LIMITS.viewportWorldDimension).toBe(
      CANDIDATE_RENDER_LIMITS.maxWorldDimension,
    );
    expect(DETACHED_RENDERER_LIMITS.surfaceDimension).toBe(
      CANDIDATE_RENDER_LIMITS.maxDimension,
    );
    expect(DETACHED_RENDERER_LIMITS.surfacePixels).toBe(
      CANDIDATE_RENDER_LIMITS.maxPixels,
    );
    // A tall page: 10 000 world units, drawn at 0.15 → 1 500 device px.
    expect(buildViewportRequest(viewport(800, 10_000, 0.15))).toEqual(
      viewport(800, 10_000, 0.15),
    );
    expect(buildViewportRequest(viewport(10_000, 800, 0.15))).toEqual(
      viewport(10_000, 800, 0.15),
    );
    for (const world of fixture.limits.viewportWorldDimension.accepted) {
      expect(() =>
        buildViewportRequest(viewport(world, 1, 0.000001)),
      ).not.toThrow();
    }
    for (const world of fixture.limits.viewportWorldDimension.rejected) {
      expect(() => buildViewportRequest(viewport(world, 1, 0.000001))).toThrow(
        DETACHED_RENDERER_INVALID_PAYLOAD,
      );
    }
    // Device pixels: an axis past 8 192, or an area past the pixel budget.
    expect(() => buildViewportRequest(viewport(10_000, 800, 1))).toThrow(
      DETACHED_RENDERER_INVALID_PAYLOAD,
    );
    expect(() => buildViewportRequest(viewport(8_192, 8_192, 1))).toThrow(
      DETACHED_RENDERER_INVALID_PAYLOAD,
    );
  });

  it('sizes a viewport surface with the f32 arithmetic the Tauri half checks it with', () => {
    // f64: ceil(800 × 0.15) = 120; f32 (Rust's set_viewport): ceil(120.00001) = 121.
    expect(
      detachedViewportDeviceSize({ width: 800, height: 10_000, scale: 0.15 }),
    ).toEqual({ width: 121, height: 1_500 });
    expect(
      detachedViewportDeviceSize({ width: 20, height: 10, scale: 1 }),
    ).toEqual({ width: 20, height: 10 });
  });

  it('rejects narrow-field overflow and exact RGBA length mismatches', () => {
    expect(() =>
      packRegisterFont({
        sessionId: fixture.session.decimal,
        familyId: 1,
        faceId: 2,
        weight: 400,
        style: 0,
        flags: 0,
        bytes: new Uint8Array(),
      }),
    ).toThrow(fixture.errors.invalidPayload);
    expect(() =>
      packRegisterFont({
        sessionId: fixture.session.decimal,
        familyId: 1,
        faceId: 2,
        weight: 700,
        style: 2,
        flags: 0,
        bytes: new Uint8Array([1]),
      }),
    ).toThrow(fixture.errors.invalidPayload);
    expect(() =>
      packRegisterAssetRgba({
        sessionId: fixture.session.decimal,
        id: 1,
        width: 2,
        height: 1,
        rgba: new Uint8Array(7),
      }),
    ).toThrow(fixture.errors.invalidPayload);
  });
});

it('owns a bounded unique selected-root export request in original order', () => {
  const nodeIds = [7, 3];
  const input = {
    sessionId: fixture.session.decimal,
    nodeIds,
    scale: 1,
    format: 0,
    quality: 100,
    contentsOnly: false,
  };
  const request = buildSelectionExportRequest(input);
  nodeIds.reverse();
  expect(request.nodeIds).toEqual([7, 3]);
  expect(Object.isFrozen(request.nodeIds)).toBe(true);
  for (const invalid of [
    [],
    [7, 7],
    Array.from({ length: 33 }, (_, index) => index),
    [-1],
    [0x100000000],
    [0.5],
  ])
    expect(() =>
      buildSelectionExportRequest({ ...input, nodeIds: invalid }),
    ).toThrow(DETACHED_RENDERER_INVALID_PAYLOAD);
  expect(
    buildSelectionExportRequest({
      ...input,
      nodeIds: [fixture.binary.registerFont.familyId, 7],
      contentsOnly: true,
    }),
  ).toEqual(fixture.json.requests.exportSelection);
});
