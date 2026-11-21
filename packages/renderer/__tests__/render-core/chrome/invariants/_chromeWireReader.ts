import {
  ANIMATION_INSTANCE_SIZE,
  ANIMATION_INSTANCE_OFFSET_FLAGS,
  ANIMATION_INSTANCE_FLAG_PLACEMENT_TRANSITION,
  ANIMATION_INSTANCE_FLAG_TINT_FADE,
  ANIMATION_PLACEMENT_TRANSITION_SIZE,
  ANIMATION_TINT_FADE_SIZE,
  ANIMATION_INSTANCE_OFFSET_TINT_COUNT,
  CHROME_SCENE_REVEAL_RECORD_SIZE,
  CHROME_SELECTION_OFFSETS,
} from '../../../../src/render-core/generated/deltaLayoutV2';
/**
 * An INDEPENDENT reader for the chrome wire's label records.
 *
 * Underscore-prefixed so Vitest's test-discovery glob ignores it (support code,
 * not a runnable spec).
 *
 * The production decoder is Rust (`scene/chrome_state.rs`), so a TypeScript
 * round-trip has nobody to round-trip against. This walks the buffer from the
 * WIRE CONTRACT instead — the header counts, the group order, and the generated
 * `CHROME_*` offsets and record sizes that both languages are generated from —
 * rather than from anything the encoder does. It is deliberately written the
 * long way round: it locates the label group by SKIPPING every group in front of
 * it, and it finds the trailing blob by skipping every group behind it too, so a
 * record size or an ordering that moved would surface here as a wrong answer
 * instead of being silently agreed with.
 *
 * The authoritative cross-language pin is elsewhere and stays there: the
 * committed `packages/render-core/tests/fixtures/chrome.bin` fixture is decoded
 * by the Rust `fixtures_roundtrip` test, which is what proves the two languages
 * read the same bytes. One fixture pins one frame; this reader exists so a
 * PROPERTY can cover the shapes that frame cannot hold — every alignment, both
 * empty and multi-byte text, and every combination of the record groups
 * the labels have to be found behind.
 */
import {
  CHROME_COMPONENT_SET_OUTLINE_RECORD_SIZE,
  CHROME_CORNER_HANDLE_RECORD_SIZE,
  CHROME_CURSOR_OFFSETS,
  CHROME_CURSOR_RECORD_SIZE,
  CHROME_FOCUS_DIM_RECORD_SIZE,
  CHROME_HEADER_FLAGS,
  CHROME_HEADER_OFFSETS,
  CHROME_HEADER_SIZE,
  CHROME_HOVER_VERTEX_RECORD_SIZE,
  CHROME_LABEL_ALIGNS,
  CHROME_LABEL_OFFSETS,
  CHROME_LABEL_RECORD_SIZE,
  CHROME_LAYOUT_GRID_RECORD_SIZE,
  CHROME_MARQUEE_RECT_SIZE,
  CHROME_MEASURE_LINE_RECORD_SIZE,
  CHROME_PATH_VERTEX_RECORD_SIZE,
  CHROME_PEN_GUIDE_RECORD_SIZE,
  CHROME_REMOTE_SELECTION_RECORD_SIZE,
  CHROME_SELECTION_RECORD_SIZE,
  CHROME_SNAP_LINE_RECORD_SIZE,
  CHROME_SNAP_LINE_OFFSETS,
  CHROME_SNAP_CONTACT_RECORD_SIZE,
} from '../../../../src/render-core/generated/deltaLayoutV2';
import type { EdgeAlign } from '../../../../src/rendering/helpers/boxLabelPlacement';

/** One label as the wire describes it — a resolved placement plus presentation. */
export interface DecodedChromeLabel {
  anchorX: number;
  anchorY: number;
  tangentX: number;
  tangentY: number;
  normalX: number;
  normalY: number;
  gapPx: number;
  fontSize: number;
  color: number;
  align: EdgeAlign;
  text: string;
  fitBasedVisibility?: boolean;
}

export interface DecodedChromeLabels {
  labels: DecodedChromeLabel[];
  /**
   * One past the last byte the contract accounts for — every fixed record group
   * plus every label text plus every cursor name. A writer and a reader that
   * agree about the layout agree about this number and the buffer's length.
   */
  endOffset: number;
}

function invert<T extends Record<string, number>>(
  table: T,
): ReadonlyMap<number, keyof T> {
  const out = new Map<number, keyof T>();
  for (const [name, code] of Object.entries(table)) {
    out.set(code, name as keyof T);
  }
  return out;
}

const ALIGN_BY_CODE = invert(CHROME_LABEL_ALIGNS);

const utf8 = new TextDecoder('utf-8', { fatal: true });

/** Read every label record, and its text, out of a chrome buffer. */
export function readChromeLabels(bytes: Uint8Array): DecodedChromeLabels {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (field: keyof typeof CHROME_HEADER_OFFSETS): number =>
    view.getUint16(CHROME_HEADER_OFFSETS[field], true);

  const labelCount = u16('labelCount');
  const cursorCount = u16('cursorCount');
  const flags = u16('flags');

  // -- walk forward to the label group -----------------------------------
  let off = CHROME_HEADER_SIZE;
  for (let n = 0; n < u16('selectionCount'); n++) {
    const vertices = view.getUint16(
      off + CHROME_SELECTION_OFFSETS.contourVertexCount,
      true,
    );
    off +=
      CHROME_SELECTION_RECORD_SIZE + vertices * CHROME_HOVER_VERTEX_RECORD_SIZE;
  }
  for (let i = 0; i < u16('snapLineCount'); i++) {
    const count = view.getUint16(
      off + CHROME_SNAP_LINE_OFFSETS.contactCount,
      true,
    );
    off +=
      CHROME_SNAP_LINE_RECORD_SIZE + count * CHROME_SNAP_CONTACT_RECORD_SIZE;
  }
  if ((flags & CHROME_HEADER_FLAGS.HAS_MARQUEE) !== 0) {
    off += CHROME_MARQUEE_RECT_SIZE;
  }
  if ((flags & CHROME_HEADER_FLAGS.HAS_FOCUS_DIM) !== 0) {
    off += CHROME_FOCUS_DIM_RECORD_SIZE;
  }
  off += u16('hoverVertexCount') * CHROME_HOVER_VERTEX_RECORD_SIZE;
  const labelsAt = off;

  // -- and keep walking to the trailing blob -----------------------------
  off += labelCount * CHROME_LABEL_RECORD_SIZE;
  const cursorsAt = off;
  off += cursorCount * CHROME_CURSOR_RECORD_SIZE;
  off += u16('cornerHandleCount') * CHROME_CORNER_HANDLE_RECORD_SIZE;
  off += u16('pathVertexCount') * CHROME_PATH_VERTEX_RECORD_SIZE;
  off += u16('measureLineCount') * CHROME_MEASURE_LINE_RECORD_SIZE;
  off += u16('remoteSelectionCount') * CHROME_REMOTE_SELECTION_RECORD_SIZE;
  off += u16('penGuideCount') * CHROME_PEN_GUIDE_RECORD_SIZE;
  off += u16('layoutGridCount') * CHROME_LAYOUT_GRID_RECORD_SIZE;
  off +=
    u16('componentSetOutlineCount') * CHROME_COMPONENT_SET_OUTLINE_RECORD_SIZE;
  off += u16('autoLayoutMarkCount') * 40;
  off += u16('sceneRevealCount') * CHROME_SCENE_REVEAL_RECORD_SIZE;
  for (let n = 0; n < u16('animationCount'); n++) {
    const flags = view.getUint32(off + ANIMATION_INSTANCE_OFFSET_FLAGS, true);
    off +=
      ANIMATION_INSTANCE_SIZE +
      view.getUint32(off + ANIMATION_INSTANCE_OFFSET_TINT_COUNT, true) * 4;
    if (flags & ANIMATION_INSTANCE_FLAG_PLACEMENT_TRANSITION)
      off += ANIMATION_PLACEMENT_TRANSITION_SIZE;
    if (flags & ANIMATION_INSTANCE_FLAG_TINT_FADE)
      off += ANIMATION_TINT_FADE_SIZE;
  }
  let blobAt = off;

  const labels: DecodedChromeLabel[] = [];
  for (let i = 0; i < labelCount; i++) {
    const at = labelsAt + i * CHROME_LABEL_RECORD_SIZE;
    const f32 = (field: keyof typeof CHROME_LABEL_OFFSETS): number =>
      view.getFloat32(at + CHROME_LABEL_OFFSETS[field], true);
    const alignCode = view.getUint8(at + CHROME_LABEL_OFFSETS.align);
    const align = ALIGN_BY_CODE.get(alignCode);
    if (align === undefined)
      throw new Error(`unknown label align ${alignCode}`);

    const textByteLen = view.getUint16(
      at + CHROME_LABEL_OFFSETS.textByteLen,
      true,
    );
    const text = utf8.decode(bytes.subarray(blobAt, blobAt + textByteLen));
    blobAt += textByteLen;
    const fitBasedVisibility =
      view.getUint8(at + CHROME_LABEL_OFFSETS.fitBasedVisibility) === 1;

    labels.push({
      anchorX: f32('anchorX'),
      anchorY: f32('anchorY'),
      tangentX: f32('tangentX'),
      tangentY: f32('tangentY'),
      normalX: f32('normalX'),
      normalY: f32('normalY'),
      gapPx: f32('gapPx'),
      fontSize: f32('fontSizePx'),
      color: view.getUint32(at + CHROME_LABEL_OFFSETS.color, true),
      align,
      text,
      ...(fitBasedVisibility ? { fitBasedVisibility } : {}),
    });
  }

  // The cursor names follow the label texts in the same blob, so consuming them
  // is what makes `endOffset` an answer about the whole buffer.
  for (let i = 0; i < cursorCount; i++) {
    const at = cursorsAt + i * CHROME_CURSOR_RECORD_SIZE;
    blobAt += view.getUint16(at + CHROME_CURSOR_OFFSETS.nameByteLen, true);
  }

  return { labels, endOffset: blobAt };
}

/** Independent protocol walk: four world points, RGBA, kind, emphasis; no text. */
export function readAutoLayoutMarks(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint16(36, true);
  const u16 = (offset: number) => view.getUint16(offset, true);
  let off = CHROME_HEADER_SIZE;
  for (let n = 0; n < u16(0); n++) {
    off += 28 + view.getUint16(off + 26, true) * 28;
  }
  for (let i = 0; i < u16(2); i++) {
    off +=
      CHROME_SNAP_LINE_RECORD_SIZE +
      view.getUint16(off + CHROME_SNAP_LINE_OFFSETS.contactCount, true) *
        CHROME_SNAP_CONTACT_RECORD_SIZE;
  }
  off +=
    u16(8) & CHROME_HEADER_FLAGS.HAS_MARQUEE ? CHROME_MARQUEE_RECT_SIZE : 0;
  off +=
    u16(8) & CHROME_HEADER_FLAGS.HAS_FOCUS_DIM
      ? CHROME_FOCUS_DIM_RECORD_SIZE
      : 0;
  off += u16(34) * 28;
  off += u16(4) * CHROME_LABEL_RECORD_SIZE + u16(6) * 16 + u16(20) * 40;
  off += u16(22) * 28 + u16(24) * 20 + u16(26) * 24;
  off += u16(28) * 20 + u16(30) * 20 + u16(32) * 16;
  const kinds = [
    'content-dash',
    'gap-band',
    'gap-handle',
    'padding-handle',
    'insertion-slot',
  ];
  return Array.from({ length: count }, (_, index) => {
    const at = off + index * 40;
    return {
      points: Array.from({ length: 4 }, (_, point) => ({
        x: view.getFloat32(at + point * 8, true),
        y: view.getFloat32(at + point * 8 + 4, true),
      })),
      color: view.getUint32(at + 32, true),
      kind: kinds[view.getUint8(at + 36)],
      state: view.getUint8(at + 37) === 1 ? 'emphasized' : 'quiet',
    };
  });
}
