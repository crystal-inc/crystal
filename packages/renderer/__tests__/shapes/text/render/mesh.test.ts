/**
 * Tests for the TextMesh builder. PixiJS is mocked at the module boundary so
 * the tests run under node/jsdom without a WebGL context. We assert on the
 * raw vertex/UV/index buffers handed to `Geometry` because they are what the
 * GPU ultimately consumes — the fake Buffer just records the payload.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

interface FakeBuffer {
  data: unknown;
  usage: number;
}

interface FakeGeometry {
  attributes: Record<string, FakeBuffer>;
  indexBuffer: FakeBuffer;
  topology: string;
}

interface FakeShader {
  type: 'shader';
  gl: { vertex: string; fragment: string };
  resources: Record<string, unknown>;
}

interface FakeMesh {
  type: 'mesh';
  geometry: FakeGeometry;
  shader: FakeShader;
}

const bufferCalls: FakeBuffer[] = [];
const meshCalls: FakeMesh[] = [];
const shaderCalls: FakeShader[] = [];

vi.mock('pixi.js', () => {
  return {
    Buffer: vi.fn(function (this: FakeBuffer, opts: { data: unknown; usage: number }) {
      this.data = opts.data;
      this.usage = opts.usage;
      bufferCalls.push(this);
    }) as unknown as new (opts: { data: unknown; usage: number }) => FakeBuffer,
    BufferUsage: {
      MAP_READ: 1,
      MAP_WRITE: 2,
      COPY_SRC: 4,
      COPY_DST: 8,
      INDEX: 16,
      VERTEX: 32,
      UNIFORM: 64,
      STORAGE: 128,
      INDIRECT: 256,
      QUERY_RESOLVE: 512,
      STATIC: 1024,
    },
    Geometry: vi.fn(function (
      this: FakeGeometry,
      opts: { attributes: Record<string, FakeBuffer>; indexBuffer: FakeBuffer; topology: string },
    ) {
      this.attributes = opts.attributes;
      this.indexBuffer = opts.indexBuffer;
      this.topology = opts.topology;
    }) as unknown as new (opts: {
      attributes: Record<string, FakeBuffer>;
      indexBuffer: FakeBuffer;
      topology: string;
    }) => FakeGeometry,
    Mesh: vi.fn(function (this: FakeMesh, opts: { geometry: FakeGeometry; shader: FakeShader }) {
      this.type = 'mesh';
      this.geometry = opts.geometry;
      this.shader = opts.shader;
      meshCalls.push(this);
    }) as unknown as new (opts: { geometry: FakeGeometry; shader: FakeShader }) => FakeMesh,
    Shader: {
      from: vi.fn(
        (opts: { gl: { vertex: string; fragment: string }; resources: Record<string, unknown> }) => {
          const s: FakeShader = { type: 'shader', gl: opts.gl, resources: opts.resources };
          shaderCalls.push(s);
          return s;
        },
      ),
    },
  };
});

// Imports must follow the mock.
import { buildTextMesh, type GlyphPlacement, type BuiltTextMesh } from '../../../../src/shapes/text/render/mesh';
import { VERTEX_SHADER, FRAGMENT_SHADER } from '../../../../src/shapes/text/render/shader';
import type { SkiaParagraph, SkiaLine, SkiaGlyphRun } from '../../../../src/shapes/text/canvaskit/skiaParagraph';
import type { AtlasLocation } from '../../../../src/shapes/text/atlas/atlas';

/**
 * The mocked Mesh/Geometry shape is intentionally simpler than the real
 * PixiJS types — attributes here hold our FakeBuffer directly, not the
 * `{ buffer, format, ... }` Attribute wrapper. We tunnel through `unknown`
 * to read the buffer payload the production code wrote.
 */
function asFake(built: BuiltTextMesh): FakeMesh {
  return built.mesh as unknown as FakeMesh;
}

beforeEach(() => {
  bufferCalls.length = 0;
  meshCalls.length = 0;
  shaderCalls.length = 0;
});

function makeRun(partial: Partial<SkiaGlyphRun> = {}): SkiaGlyphRun {
  return {
    text: 'a',
    glyphIds: [1],
    advancesX: [10],
    advancesY: [0],
    clusters: [0],
    fontFamily: 'Inter',
    fontSize: 16,
    fontWeight: 400,
    italic: false,
    color: '#000000',
    pmStart: 0,
    pmEnd: 1,
    inlineSize: 10,
    ...partial,
  };
}

function makeLine(runs: readonly SkiaGlyphRun[], partial: Partial<SkiaLine> = {}): SkiaLine {
  const inlineSize = runs.reduce((acc, r) => acc + r.inlineSize, 0);
  return {
    runs,
    baseline: 14,
    blockSize: 20,
    inlineSize,
    blockStart: 0,
    isFirstLineOfParagraph: true,
    isLastLineOfParagraph: true,
    pmStart: 0,
    pmEnd: 1,
    ...partial,
  };
}

function makeParagraph(lines: readonly SkiaLine[]): SkiaParagraph {
  const inlineSize = lines.reduce((acc, l) => Math.max(acc, l.inlineSize), 0);
  const blockSize = lines.reduce((acc, l) => acc + l.blockSize, 0);
  return {
    lines,
    inlineSize,
    blockSize,
    truncated: false,
    // Skia handle — never touched by the mesh builder; cast for fixture.
    paragraph: {} as SkiaParagraph['paragraph'],
  };
}

function loc(partial: Partial<AtlasLocation> = {}): AtlasLocation {
  return {
    id: 'glyph-id',
    x: 0,
    y: 0,
    w: 12,
    h: 16,
    lastFrame: 0,
    pageIndex: 0,
    format: 'R8',
    ...partial,
  };
}

const atlasTextureSource = { __atlas: true } as unknown as import('pixi.js').TextureSource;

describe('buildTextMesh', () => {
  it('builds an empty geometry for an empty paragraph (no vertices, no indices)', () => {
    const paragraph = makeParagraph([]);
    const result = buildTextMesh({
      paragraph,
      placements: [],
      atlasTextureSource,
      atlasPageWidth: 1024,
      atlasPageHeight: 1024,
    });

    expect(result.vertexCount).toBe(0);
    expect(result.indexCount).toBe(0);

    const positions = asFake(result).geometry.attributes.aPosition!.data as Float32Array;
    const indices = asFake(result).geometry.indexBuffer.data as Uint32Array;
    expect(positions.length).toBe(0);
    expect(indices.length).toBe(0);
  });

  it('emits 4 vertices + 6 indices for a single-glyph run with correct positions and UVs', () => {
    const paragraph = makeParagraph([
      makeLine([makeRun({ glyphIds: [42], advancesX: [10], inlineSize: 10 })], {
        baseline: 14,
        blockStart: 0,
      }),
    ]);

    const placements: GlyphPlacement[] = [
      {
        lineIndex: 0,
        runIndex: 0,
        glyphIndex: 0,
        // Tile is 12x16 at (5, 7) on a 64x64 page. The glyph pen is 3px from
        // the tile's left edge, 14px from the top (baseline anchor).
        location: loc({ x: 5, y: 7, w: 12, h: 16, format: 'R8' }),
        tileOriginX: 3,
        tileOriginY: 14,
      },
    ];

    const result = buildTextMesh({
      paragraph,
      placements,
      atlasTextureSource,
      atlasPageWidth: 64,
      atlasPageHeight: 64,
    });

    expect(result.vertexCount).toBe(4);
    expect(result.indexCount).toBe(6);

    const positions = asFake(result).geometry.attributes.aPosition!.data as Float32Array;
    const uvs = asFake(result).geometry.attributes.aUV!.data as Float32Array;
    const indices = asFake(result).geometry.indexBuffer.data as Uint32Array;

    // Pen position is (0, 14) — runStartInline=0, runLocalX=0, baseline=14.
    // Tile top-left = pen - tileOrigin = (0 - 3, 14 - 14) = (-3, 0).
    // Tile bottom-right = (-3 + 12, 0 + 16) = (9, 16).
    expect(Array.from(positions)).toEqual([
      -3, 0, // TL
      9, 0, // TR
      -3, 16, // BL
      9, 16, // BR
    ]);

    // UVs: (5/64, 7/64) to ((5+12)/64, (7+16)/64) = (0.078125, 0.109375) to (0.265625, 0.359375)
    const uvLeft = 5 / 64;
    const uvTop = 7 / 64;
    const uvRight = 17 / 64;
    const uvBottom = 23 / 64;
    expect(uvs[0]).toBeCloseTo(uvLeft);
    expect(uvs[1]).toBeCloseTo(uvTop);
    expect(uvs[2]).toBeCloseTo(uvRight);
    expect(uvs[3]).toBeCloseTo(uvTop);
    expect(uvs[4]).toBeCloseTo(uvLeft);
    expect(uvs[5]).toBeCloseTo(uvBottom);
    expect(uvs[6]).toBeCloseTo(uvRight);
    expect(uvs[7]).toBeCloseTo(uvBottom);

    // Indices: two triangles (TL, BL, TR / TR, BL, BR).
    expect(Array.from(indices)).toEqual([0, 2, 1, 1, 2, 3]);
  });

  it('advances positions cumulatively across multiple glyphs in a run', () => {
    const paragraph = makeParagraph([
      makeLine(
        [makeRun({ glyphIds: [1, 2, 3], advancesX: [10, 12, 8], advancesY: [0, 0, 0], inlineSize: 30 })],
        { baseline: 14, blockStart: 0 },
      ),
    ]);

    // tileOriginX = 0, tileOriginY = 0 so tile TL = pen position.
    const placements: GlyphPlacement[] = [0, 1, 2].map((gi) => ({
      lineIndex: 0,
      runIndex: 0,
      glyphIndex: gi,
      location: loc({ x: 0, y: 0, w: 8, h: 16, format: 'R8' }),
      tileOriginX: 0,
      tileOriginY: 0,
    }));

    const result = buildTextMesh({
      paragraph,
      placements,
      atlasTextureSource,
      atlasPageWidth: 64,
      atlasPageHeight: 64,
    });

    expect(result.vertexCount).toBe(12);
    expect(result.indexCount).toBe(18);

    const positions = asFake(result).geometry.attributes.aPosition!.data as Float32Array;
    // Glyph 0: pen=(0, 14), tile TL=(0, 14)
    expect(positions[0]).toBe(0);
    expect(positions[1]).toBe(14);
    // Glyph 1: pen=(10, 14) (after advance of glyph 0), tile TL=(10, 14)
    expect(positions[8]).toBe(10);
    expect(positions[9]).toBe(14);
    // Glyph 2: pen=(22, 14) (10 + 12), tile TL=(22, 14)
    expect(positions[16]).toBe(22);
    expect(positions[17]).toBe(14);
  });

  it('assigns aFieldType 0.0 to R8 glyphs and 1.0 to RGBA8 glyphs', () => {
    const paragraph = makeParagraph([
      makeLine(
        [
          makeRun({ glyphIds: [1], advancesX: [10], inlineSize: 10 }),
          makeRun({ glyphIds: [2], advancesX: [10], inlineSize: 10, color: '#ff0000' }),
        ],
        { baseline: 14 },
      ),
    ]);

    const placements: GlyphPlacement[] = [
      {
        lineIndex: 0,
        runIndex: 0,
        glyphIndex: 0,
        location: loc({ format: 'R8' }),
        tileOriginX: 0,
        tileOriginY: 0,
      },
      {
        lineIndex: 0,
        runIndex: 1,
        glyphIndex: 0,
        location: loc({ format: 'RGBA8' }),
        tileOriginX: 0,
        tileOriginY: 0,
      },
    ];

    const result = buildTextMesh({
      paragraph,
      placements,
      atlasTextureSource,
      atlasPageWidth: 64,
      atlasPageHeight: 64,
    });

    const fieldTypes = asFake(result).geometry.attributes.aFieldType!.data as Float32Array;
    // First glyph: 4 verts of fieldType 0 (R8)
    expect(fieldTypes[0]).toBe(0);
    expect(fieldTypes[1]).toBe(0);
    expect(fieldTypes[2]).toBe(0);
    expect(fieldTypes[3]).toBe(0);
    // Second glyph: 4 verts of fieldType 1 (RGBA8)
    expect(fieldTypes[4]).toBe(1);
    expect(fieldTypes[5]).toBe(1);
    expect(fieldTypes[6]).toBe(1);
    expect(fieldTypes[7]).toBe(1);
  });

  it('parses CSS run color into per-vertex aColor (hex)', () => {
    const paragraph = makeParagraph([
      makeLine([makeRun({ color: '#ff0000', glyphIds: [1], advancesX: [10], inlineSize: 10 })], {
        baseline: 14,
      }),
    ]);

    const placements: GlyphPlacement[] = [
      {
        lineIndex: 0,
        runIndex: 0,
        glyphIndex: 0,
        location: loc(),
        tileOriginX: 0,
        tileOriginY: 0,
      },
    ];

    const result = buildTextMesh({
      paragraph,
      placements,
      atlasTextureSource,
      atlasPageWidth: 64,
      atlasPageHeight: 64,
    });

    const colors = asFake(result).geometry.attributes.aColor!.data as Float32Array;
    // Pure red, opaque, on every vertex.
    for (let v = 0; v < 4; v++) {
      expect(colors[v * 4 + 0]).toBeCloseTo(1); // R
      expect(colors[v * 4 + 1]).toBeCloseTo(0); // G
      expect(colors[v * 4 + 2]).toBeCloseTo(0); // B
      expect(colors[v * 4 + 3]).toBeCloseTo(1); // A
    }
  });

  it('parses rgba() run color including alpha', () => {
    const paragraph = makeParagraph([
      makeLine(
        [makeRun({ color: 'rgba(0, 128, 255, 0.5)', glyphIds: [1], advancesX: [10], inlineSize: 10 })],
        { baseline: 14 },
      ),
    ]);
    const placements: GlyphPlacement[] = [
      {
        lineIndex: 0,
        runIndex: 0,
        glyphIndex: 0,
        location: loc(),
        tileOriginX: 0,
        tileOriginY: 0,
      },
    ];
    const result = buildTextMesh({
      paragraph,
      placements,
      atlasTextureSource,
      atlasPageWidth: 64,
      atlasPageHeight: 64,
    });

    const colors = asFake(result).geometry.attributes.aColor!.data as Float32Array;
    expect(colors[0]).toBeCloseTo(0); // R
    expect(colors[1]).toBeCloseTo(128 / 255, 2); // G
    expect(colors[2]).toBeCloseTo(1); // B
    expect(colors[3]).toBeCloseTo(0.5); // A
  });

  it('builds the shader from the Task 6 shader constants and binds the atlas as uAtlas', () => {
    const paragraph = makeParagraph([
      makeLine([makeRun({ glyphIds: [1], advancesX: [10], inlineSize: 10 })], { baseline: 14 }),
    ]);
    const placements: GlyphPlacement[] = [
      { lineIndex: 0, runIndex: 0, glyphIndex: 0, location: loc(), tileOriginX: 0, tileOriginY: 0 },
    ];
    const result = buildTextMesh({
      paragraph,
      placements,
      atlasTextureSource,
      atlasPageWidth: 64,
      atlasPageHeight: 64,
    });

    expect(shaderCalls).toHaveLength(1);
    expect(shaderCalls[0]!.gl.vertex).toBe(VERTEX_SHADER);
    expect(shaderCalls[0]!.gl.fragment).toBe(FRAGMENT_SHADER);
    expect(shaderCalls[0]!.resources.uAtlas).toBe(atlasTextureSource);
    expect(asFake(result).shader).toBe(shaderCalls[0]);
  });

  it('silently skips glyphs without a matching placement', () => {
    // Run with 3 glyphs; only the middle one has a placement.
    const paragraph = makeParagraph([
      makeLine(
        [makeRun({ glyphIds: [1, 2, 3], advancesX: [10, 10, 10], advancesY: [0, 0, 0], inlineSize: 30 })],
        { baseline: 14 },
      ),
    ]);

    const placements: GlyphPlacement[] = [
      { lineIndex: 0, runIndex: 0, glyphIndex: 1, location: loc(), tileOriginX: 0, tileOriginY: 0 },
    ];

    const result = buildTextMesh({
      paragraph,
      placements,
      atlasTextureSource,
      atlasPageWidth: 64,
      atlasPageHeight: 64,
    });

    expect(result.vertexCount).toBe(4);
    expect(result.indexCount).toBe(6);

    // The placed glyph is glyph 1: pen=(10, 14), tile TL=(10, 14).
    const positions = asFake(result).geometry.attributes.aPosition!.data as Float32Array;
    expect(positions[0]).toBe(10);
    expect(positions[1]).toBe(14);
  });

  it('uses triangle-list topology', () => {
    const paragraph = makeParagraph([
      makeLine([makeRun({ glyphIds: [1], advancesX: [10], inlineSize: 10 })], { baseline: 14 }),
    ]);
    const placements: GlyphPlacement[] = [
      { lineIndex: 0, runIndex: 0, glyphIndex: 0, location: loc(), tileOriginX: 0, tileOriginY: 0 },
    ];
    const result = buildTextMesh({
      paragraph,
      placements,
      atlasTextureSource,
      atlasPageWidth: 64,
      atlasPageHeight: 64,
    });
    expect(asFake(result).geometry.topology).toBe('triangle-list');
  });
});
