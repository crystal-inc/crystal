import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { preflightSceneRasterizerRequest } from '../../../src/render-core/SceneRasterizer';
import {
  createRasterizerRequest,
  exactPixelBoundaryArb,
  hostileResourceBoundaryArb,
  invalidScalarArb,
  resourceBytesArb,
  selectedRootOrderArb,
  viewportBoundaryArb,
} from './_sceneRasterizerArbitraries';

const MAX_ENTRY_BYTES = 20 * 1024 * 1024;
const MAX_INPUT_BYTES = 64 * 1024 * 1024;
const MAX_RESOURCES = 512;

it.prop([viewportBoundaryArb], { numRuns: 100 })(
  'accepts exact min/max viewport, output-byte, and wall-time boundaries',
  ({ timeoutMs, viewport }) => {
    const request = createRasterizerRequest(['root-a']);

    const result = preflightSceneRasterizerRequest({
      ...request,
      viewport,
      timeoutMs,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.viewport).toEqual(viewport);
    expect(result.value.timeoutMs).toBe(timeoutMs);
  },
);

it.prop([exactPixelBoundaryArb], { numRuns: 24 })(
  'accepts generated viewports at the exact 64M scaled-pixel boundary',
  ({ height, scale, width }) => {
    const request = createRasterizerRequest(['root-a']);

    const result = preflightSceneRasterizerRequest({
      ...request,
      viewport: { ...request.viewport, height, scale, width },
    });

    expect(width * height * scale * scale).toBe(64_000_000);
    expect(result.ok).toBe(true);
  },
);

it.prop([hostileResourceBoundaryArb], { numRuns: 30 })(
  'enforces generated resource count, entry-byte, and aggregate-byte boundaries before byte entry scans',
  ({ boundary, delta }) => {
    const request = createRasterizerRequest(['root-a']);
    let byteShapeScans = 0;
    const hostileBytes = (length: number): number[] =>
      new Proxy(new Array<number>(length), {
        ownKeys: () => {
          byteShapeScans += 1;
          throw new Error('byte shape scan reached');
        },
      });
    let fonts: unknown[] = [];
    let images: unknown[] = [];
    if (boundary === 'count') {
      images = new Array(MAX_RESOURCES + delta).fill(null);
    } else if (boundary === 'entry-bytes') {
      fonts = [{
        id: 'font-0',
        family: 'Boundary',
        weight: 400,
        style: 'normal',
        bytes: hostileBytes(MAX_ENTRY_BYTES + delta),
        contentHash: `sha256:${'0'.repeat(64)}`,
      }];
    } else {
      const lengths = [
        MAX_ENTRY_BYTES,
        MAX_ENTRY_BYTES,
        MAX_ENTRY_BYTES,
        MAX_INPUT_BYTES - 3 * MAX_ENTRY_BYTES + delta,
      ];
      fonts = lengths.map((length, index) => ({
        id: `font-${index}`,
        family: `Boundary ${index}`,
        weight: 400,
        style: 'normal',
        bytes: hostileBytes(length),
        contentHash: `sha256:${'0'.repeat(64)}`,
      }));
    }

    const result = preflightSceneRasterizerRequest({
      ...request,
      materialization: {
        ...request.materialization,
        resources: {
          ...request.materialization.resources,
          fonts,
          images,
        },
      },
    });

    expect(result.ok).toBe(false);
    if (boundary === 'count' && delta === 1) {
      expect(result).toMatchObject({
        error: {
          kind: 'resource-limit',
          limit: 'resource-count',
          actual: MAX_RESOURCES + 1,
        },
      });
    } else if (boundary === 'aggregate-bytes' && delta === 1) {
      expect(result).toMatchObject({
        error: {
          kind: 'resource-limit',
          limit: 'input-resource-bytes',
          actual: MAX_INPUT_BYTES + 1,
        },
      });
    }
    if (boundary === 'entry-bytes' || boundary === 'aggregate-bytes') {
      expect(byteShapeScans).toBe(delta === 0 ? 1 : 0);
    }
  },
  15_000,
);

it.prop([resourceBytesArb, selectedRootOrderArb], { numRuns: 100 })(
  'is deterministic, preserves selected-root order, owns data, and never mutates generated valid requests',
  (bytes, rootIds) => {
    const request = createRasterizerRequest(undefined, bytes);
    const input = {
      ...request,
      selection: { rootIds: [...rootIds] },
      // A transported resource bundle belongs to the request. The codec can
      // share an in-process bundle it has already validated and frozen.
      materialization: {
        ...request.materialization,
        resources: structuredClone(request.materialization.resources),
      },
    };
    const before = JSON.stringify(input);

    const first = preflightSceneRasterizerRequest(input);
    const second = preflightSceneRasterizerRequest(input);

    expect(first).toEqual(second);
    expect(JSON.stringify(input)).toBe(before);
    expect(first.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(first.value.selection.rootIds).toEqual(rootIds);
    expect(first.value.selection.rootIds).not.toBe(input.selection.rootIds);
    expect(first.value.snapshot).not.toBe(input.materialization.snapshot);
    expect(first.value.resources).not.toBe(input.materialization.resources);
  },
);

it.prop(
  [fc.constantFrom('scale', 'width', 'height', 'maxOutputBytes'), invalidScalarArb],
  { numRuns: 100 },
)(
  'rejects generated hostile viewport scalar classes without coercion or mutation',
  (field, value) => {
    const request = createRasterizerRequest(['root-a']);
    const viewport = { ...request.viewport, [field]: value };
    const before = Object.getOwnPropertyDescriptors(viewport);

    const result = preflightSceneRasterizerRequest({ ...request, viewport });

    expect(result.ok).toBe(false);
    expect(Object.getOwnPropertyDescriptors(viewport)).toEqual(before);
  },
);

it.prop(
  [fc.integer({ min: 0, max: 40 }), fc.boolean()],
  { numRuns: 100 },
)(
  'bounds hostile selection cardinalities before element traversal',
  (length, sparse) => {
    const request = createRasterizerRequest(['root-a']);
    const rootIds = sparse
      ? new Array<string>(length)
      : Array.from({ length }, () => 'root-a');

    const result = preflightSceneRasterizerRequest({
      ...request,
      selection: { rootIds },
    });

    if (length === 1 && !sparse) expect(result.ok).toBe(true);
    else expect(result.ok).toBe(false);
    if (length > 32) {
      expect(result).toMatchObject({
        ok: false,
        error: { kind: 'resource-limit', limit: 'root-count', actual: length },
      });
    }
  },
);
