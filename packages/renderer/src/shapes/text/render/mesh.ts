/**
 * TextMesh builder.
 *
 * Walks a `SkiaParagraph` (per-line, per-run glyph data from CanvasKit) plus a
 * caller-supplied list of `GlyphPlacement`s that map each glyph to an atlas
 * tile, and emits a single PixiJS v8 `Mesh` whose geometry carries per-vertex
 * `aPosition` / `aUV` / `aColor` / `aFieldType` attributes consumed by the
 * shader in `./shader.ts`.
 *
 * Per V4 spec: one mesh per text node. PixiJS v8 `BatchableMesh` does NOT
 * auto-batch meshes that use a custom shader — collapsing every text node
 * into a single mesh would defeat per-node culling and dirty-tracking. The
 * future multi-node atlas batch is a separate PR (#6 conditional).
 */
import { Buffer, BufferUsage, Geometry, Mesh, Shader, type TextureSource } from 'pixi.js';
import { cssToRgba } from '@repo/paint';
import type { SkiaParagraph } from '../canvaskit/skiaParagraph';
import type { AtlasLocation } from '../atlas/atlas';
import { VERTEX_SHADER, FRAGMENT_SHADER } from './shader';

/**
 * Per-glyph mapping from the glyph data in `SkiaParagraph` to the atlas tile
 * that holds its rasterized pixels. The caller (TextShape in Task 9) is
 * responsible for ensuring each glyph referenced by the paragraph has been
 * rasterized + uploaded into the atlas, and supplies the mapping here.
 *
 * `tileOriginX` / `tileOriginY` is the pixel offset from the atlas tile's
 * top-left to the glyph's pen origin (baseline anchor) — i.e. `baselineX` /
 * `baselineY` returned by the rasterizer. The mesh builder subtracts these
 * from the layout-time pen position to place the tile.
 */
export interface GlyphPlacement {
  /** Line index into SkiaParagraph.lines */
  lineIndex: number;
  /** Run index into the line's runs */
  runIndex: number;
  /** Glyph index into the run's glyphIds */
  glyphIndex: number;
  /** Atlas location for this glyph (page, x, y, w, h, format). */
  location: AtlasLocation;
  /** Pixel offset from tile top-left to the glyph's pen origin (x-axis). */
  tileOriginX: number;
  /** Pixel offset from tile top-left to the glyph's pen origin (baseline). */
  tileOriginY: number;
}

export interface BuildTextMeshInput {
  paragraph: SkiaParagraph;
  placements: readonly GlyphPlacement[];
  atlasTextureSource: TextureSource;
  atlasPageWidth: number;
  atlasPageHeight: number;
}

export interface BuiltTextMesh {
  mesh: Mesh<Geometry, Shader>;
  /** Total vertex count emitted (for diagnostics). */
  vertexCount: number;
  /** Total index count emitted. */
  indexCount: number;
}

const VERTS_PER_GLYPH = 4;
const INDICES_PER_GLYPH = 6;

/**
 * Build a PixiJS v8 Mesh that renders all glyphs of a paragraph using a
 * shared atlas texture.
 *
 * The shader branches per-glyph on `aFieldType`:
 *   0.0 = R8 alpha-only glyph (tinted by aColor)
 *   1.0 = RGBA8 color glyph (COLRv1 emoji)
 *
 * Positions are emitted in node-local coordinates (PixiJS world + projection
 * matrix layer on top). The y axis grows downward — matches CSS / PixiJS
 * convention and the layout's `blockStart` / `baseline` axis.
 */
export function buildTextMesh(input: BuildTextMeshInput): BuiltTextMesh {
  const { paragraph, placements, atlasTextureSource, atlasPageWidth, atlasPageHeight } = input;

  // Group placements by (lineIndex, runIndex, glyphIndex) for O(1) lookup
  // during the walk. A single glyph can only have one placement; later
  // entries with the same key overwrite earlier ones (caller contract).
  const placementMap = new Map<string, GlyphPlacement>();
  for (const p of placements) {
    placementMap.set(`${p.lineIndex}:${p.runIndex}:${p.glyphIndex}`, p);
  }

  // First pass: count placed glyphs so we can size buffers exactly. A glyph
  // without a matching placement is silently skipped (the caller is the one
  // who failed to upload it; the mesh just renders what it has).
  let placedGlyphs = 0;
  for (let li = 0; li < paragraph.lines.length; li++) {
    const line = paragraph.lines[li]!;
    for (let ri = 0; ri < line.runs.length; ri++) {
      const run = line.runs[ri]!;
      for (let gi = 0; gi < run.glyphIds.length; gi++) {
        if (placementMap.has(`${li}:${ri}:${gi}`)) placedGlyphs++;
      }
    }
  }

  const vertexCount = placedGlyphs * VERTS_PER_GLYPH;
  const indexCount = placedGlyphs * INDICES_PER_GLYPH;

  // Empty paragraph: still build a valid empty geometry so the mesh exists
  // and can be reused (TextShape may re-fill it later as text appears).
  const positions = new Float32Array(vertexCount * 2);
  const uvs = new Float32Array(vertexCount * 2);
  const colors = new Float32Array(vertexCount * 4);
  const fieldTypes = new Float32Array(vertexCount);
  const indices = new Uint32Array(indexCount);

  let v = 0; // vertex cursor (vertex index, NOT float offset)
  let i = 0; // index cursor

  // Walk paragraph in line / run / glyph order, summing advances per run.
  // Each run starts at `runStartInline` measured from the line's leading
  // edge; `runStartInline` is the cumulative sum of preceding runs'
  // `inlineSize`. CanvasKit lays out runs left-to-right within a line.
  for (let li = 0; li < paragraph.lines.length; li++) {
    const line = paragraph.lines[li]!;
    const baselineY = line.blockStart + line.baseline;
    let runStartInline = 0;

    for (let ri = 0; ri < line.runs.length; ri++) {
      const run = line.runs[ri]!;
      const color = parseRunColor(run.color);

      // Cumulative per-glyph advance within the run.
      let runLocalX = 0;
      let runLocalY = 0;

      for (let gi = 0; gi < run.glyphIds.length; gi++) {
        const placement = placementMap.get(`${li}:${ri}:${gi}`);
        const advX = run.advancesX[gi] ?? 0;
        const advY = run.advancesY[gi] ?? 0;

        if (placement) {
          // Pen position for this glyph (in node-local layout coordinates).
          const penX = runStartInline + runLocalX;
          const penY = baselineY + runLocalY;

          // Tile top-left corner — back off from pen by the rasterizer's
          // tile origin so the glyph's pen lands on the layout pen.
          const tileX = penX - placement.tileOriginX;
          const tileY = penY - placement.tileOriginY;
          const tileW = placement.location.w;
          const tileH = placement.location.h;

          // UV bounds of the atlas tile within its page.
          const uvLeft = placement.location.x / atlasPageWidth;
          const uvTop = placement.location.y / atlasPageHeight;
          const uvRight = (placement.location.x + tileW) / atlasPageWidth;
          const uvBottom = (placement.location.y + tileH) / atlasPageHeight;

          const fieldType = placement.location.format === 'R8' ? 0.0 : 1.0;

          // Emit 4 vertices in TL, TR, BL, BR order.
          // Positions
          positions[v * 2 + 0] = tileX;
          positions[v * 2 + 1] = tileY;
          positions[v * 2 + 2] = tileX + tileW;
          positions[v * 2 + 3] = tileY;
          positions[v * 2 + 4] = tileX;
          positions[v * 2 + 5] = tileY + tileH;
          positions[v * 2 + 6] = tileX + tileW;
          positions[v * 2 + 7] = tileY + tileH;

          // UVs
          uvs[v * 2 + 0] = uvLeft;
          uvs[v * 2 + 1] = uvTop;
          uvs[v * 2 + 2] = uvRight;
          uvs[v * 2 + 3] = uvTop;
          uvs[v * 2 + 4] = uvLeft;
          uvs[v * 2 + 5] = uvBottom;
          uvs[v * 2 + 6] = uvRight;
          uvs[v * 2 + 7] = uvBottom;

          // Colors (same RGBA on all 4 verts).
          for (let k = 0; k < 4; k++) {
            colors[(v + k) * 4 + 0] = color.r;
            colors[(v + k) * 4 + 1] = color.g;
            colors[(v + k) * 4 + 2] = color.b;
            colors[(v + k) * 4 + 3] = color.a;
            fieldTypes[v + k] = fieldType;
          }

          // Indices — two triangles (CCW with y-down: TL, BL, TR / TR, BL, BR).
          indices[i + 0] = v + 0;
          indices[i + 1] = v + 2;
          indices[i + 2] = v + 1;
          indices[i + 3] = v + 1;
          indices[i + 4] = v + 2;
          indices[i + 5] = v + 3;

          v += VERTS_PER_GLYPH;
          i += INDICES_PER_GLYPH;
        }

        runLocalX += advX;
        runLocalY += advY;
      }

      runStartInline += run.inlineSize;
    }
  }

  const geometry = new Geometry({
    attributes: {
      aPosition: new Buffer({ data: positions, usage: BufferUsage.VERTEX | BufferUsage.COPY_DST }),
      aUV: new Buffer({ data: uvs, usage: BufferUsage.VERTEX | BufferUsage.COPY_DST }),
      aColor: new Buffer({ data: colors, usage: BufferUsage.VERTEX | BufferUsage.COPY_DST }),
      aFieldType: new Buffer({ data: fieldTypes, usage: BufferUsage.VERTEX | BufferUsage.COPY_DST }),
    },
    indexBuffer: new Buffer({ data: indices, usage: BufferUsage.INDEX | BufferUsage.COPY_DST }),
    topology: 'triangle-list',
  });

  const shader = Shader.from({
    gl: { vertex: VERTEX_SHADER, fragment: FRAGMENT_SHADER },
    resources: {
      uAtlas: atlasTextureSource,
    },
  });

  const mesh = new Mesh<Geometry, Shader>({ geometry, shader });

  return { mesh, vertexCount, indexCount };
}

interface RGBAFloat {
  r: number;
  g: number;
  b: number;
  a: number;
}

const BLACK: RGBAFloat = { r: 0, g: 0, b: 0, a: 1 };

function parseRunColor(css: string): RGBAFloat {
  const parsed = cssToRgba(css);
  if (!parsed) return BLACK;
  return { r: parsed.r, g: parsed.g, b: parsed.b, a: parsed.a };
}
