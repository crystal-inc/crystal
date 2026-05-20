import { screenToWorld, screenDistanceToWorld } from '@repo/engine/geometry';
import { createImageNode } from '@repo/engine/nodes';
import type { BaseNode } from '@repo/engine/nodes';
import { insertAtWorldPoint } from '@repo/engine/operations';
import { parseSvg } from '@repo/engine/svg-import';
import { SVG_MIME, isSvgFile, isImageFile, isImageMime, looksLikeSvgMarkup } from '@repo/shared';
import type { EngineContext } from '../../core/EnginePlugin';
import type { InteractionMode } from '../../types';
import { BaseInputHandler } from '../InteractionLayer';
import { pasteNodeIds } from '../../shortcuts/actions';

const DEFAULT_IMAGE_SIZE_PX = 400;

/**
 * Marker attribute that identifies HTML clipboard content as having been
 * written by our own copy handler. The browser sniffs `text/html` regardless
 * of source, so the marker is how we tell "user just copied a canvas node"
 * apart from "user pasted some HTML from a web page".
 *
 * Mirrors Figma's approach (their HTML has `data-metadata` + `data-buffer`
 * attributes carrying base64-encoded Kiwi payloads). We carry just the
 * node ids — cross-session paste isn't a goal yet, and ids work for the
 * single-document case.
 */
const CLIPBOARD_MARKER_ATTR = 'data-glaze-clipboard';
const CLIPBOARD_MARKER_RE = new RegExp(`${CLIPBOARD_MARKER_ATTR}="([^"]+)"`);

interface InternalClipboardPayload {
  source: 'glaze';
  nodeIds: string[];
}

/** Normalised drop / paste payload — produced by detection, consumed by placement. */
type Payload =
  | { kind: 'internal'; nodeIds: string[] }
  | { kind: 'svg-text'; text: string }
  | { kind: 'svg-file'; file: File }
  | { kind: 'image-file'; file: File };

const COMMIT_LABEL: Record<Payload['kind'], string> = {
  internal: 'Paste',
  'svg-text': 'Paste SVG',
  'svg-file': 'Drop SVG',
  'image-file': 'Drop image',
};

function readFileAsDataURL(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => resolve(e.target!.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function getImageDimensions(file: File): Promise<{ width: number; height: number }> {
  return createImageBitmap(file).then((bitmap) => {
    const { width, height } = bitmap;
    bitmap.close();
    return { width, height };
  });
}

/** Try to read our internal-paste marker out of `text/html` clipboard content. */
function readInternalMarker(html: string): InternalClipboardPayload | null {
  const match = html.match(CLIPBOARD_MARKER_RE);
  if (!match) return null;
  try {
    const decoded = atob(match[1]!);
    const parsed = JSON.parse(decoded) as Partial<InternalClipboardPayload>;
    if (parsed.source === 'glaze' && Array.isArray(parsed.nodeIds)) {
      return { source: 'glaze', nodeIds: parsed.nodeIds.filter((id): id is string => typeof id === 'string') };
    }
  } catch {
    // fall through
  }
  return null;
}

/**
 * Detect a payload from clipboard items. Priority order:
 *   1. our own internal marker in `text/html` (canvas node copy)
 *   2. inline SVG markup pasted as text (`text/plain` / `text/html` `<svg…`)
 *   3. SVG file in the clipboard
 *   4. any other image file
 *
 * Whatever the user copied most recently is what's in the system clipboard;
 * detection order determines what wins on ties (e.g. our HTML marker beats
 * a fallback `text/plain` we wrote alongside it).
 */
async function detectPaste(items: DataTransferItemList): Promise<Payload | null> {
  // DataTransferItem objects are only valid during the synchronous part of
  // the paste event dispatch — once we `await`, the browser invalidates
  // them and subsequent `.getAsString` / `.getAsFile` / `.type` reads return
  // empty/null. Capture everything we might need in one synchronous pass,
  // *then* await.
  const stringReads: { type: string; promise: Promise<string> }[] = [];
  let svgFile: File | null = null;
  let imgFile: File | null = null;
  for (const item of Array.from(items)) {
    if (item.kind === 'string') {
      if (item.type === 'text/plain' || item.type === 'text/html') {
        stringReads.push({ type: item.type, promise: new Promise<string>((res) => item.getAsString(res)) });
      }
    } else if (item.kind === 'file') {
      const f = item.getAsFile();
      if (!f) continue;
      if (item.type === SVG_MIME) svgFile ??= f;
      else if (isImageMime(item.type)) imgFile ??= f;
    }
  }

  const texts = await Promise.all(stringReads.map((r) => r.promise));

  // 1. Internal marker in any HTML text wins outright.
  for (let i = 0; i < texts.length; i++) {
    if (stringReads[i]!.type !== 'text/html') continue;
    const marker = readInternalMarker(texts[i]!);
    if (marker) return { kind: 'internal', nodeIds: marker.nodeIds };
  }

  // 2. Inline SVG markup — accepts text/plain or text/html.
  for (const text of texts) {
    if (looksLikeSvgMarkup(text)) return { kind: 'svg-text', text };
  }

  // TODO(text-node): once the renderer has a TextShape + font registry
  // (see TODO in @repo/engine/svg-import walker.ts case 'text'), any
  // remaining non-empty `text` here should produce a `kind: 'text'`
  // payload that emits an engine `text` node at the drop point. Until
  // then we drop plain-text pastes silently — the alternative would be
  // to outline glyphs the way the SVG <text> path did, which we just
  // tore out.

  if (svgFile) return { kind: 'svg-file', file: svgFile };
  if (imgFile) return { kind: 'image-file', file: imgFile };
  return null;
}

/** Detect a payload from a single dropped file. */
function detectDrop(file: File): Payload | null {
  if (isSvgFile(file)) return { kind: 'svg-file', file };
  if (isImageFile(file)) return { kind: 'image-file', file };
  return null;
}

export class ClipboardHandler extends BaseInputHandler {
  readonly name = 'clipboard';
  readonly priority = 0;

  private onCopy!: (e: ClipboardEvent) => void;
  private onPaste!: (e: ClipboardEvent) => Promise<void>;
  private onDrop!: (e: DragEvent) => Promise<void>;
  private onDragOver!: (e: DragEvent) => void;

  isActiveInMode(_mode: InteractionMode): boolean { return true; }
  canHandle(_event: PointerEvent, _canvas: HTMLCanvasElement): boolean { return false; }
  onPointerDown(_event: PointerEvent, _canvas: HTMLCanvasElement): void {}
  onPointerMove(_event: PointerEvent, _canvas: HTMLCanvasElement): void {}
  onPointerUp(_event: PointerEvent, _canvas: HTMLCanvasElement): void {}

  init(context: EngineContext): void {
    super.init(context);

    this.onCopy = (e: ClipboardEvent): void => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const { selectedIds } = context.state.getSelection();
      if (selectedIds.size === 0) return;
      const data: InternalClipboardPayload = { source: 'glaze', nodeIds: [...selectedIds] };
      const encoded = btoa(JSON.stringify(data));
      // `<meta>` is innocuous when pasted into a rich-text target — no
      // visible content. The marker travels in the attribute.
      const html = `<meta ${CLIPBOARD_MARKER_ATTR}="${encoded}">`;
      e.preventDefault();
      e.clipboardData?.setData('text/html', html);
      e.clipboardData?.setData('text/plain', `Glaze: ${selectedIds.size} node(s) copied`);
    };

    this.onPaste = async (e: ClipboardEvent): Promise<void> => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      const payload = await detectPaste(items);
      if (!payload) return;
      e.preventDefault();
      try {
        await this.placePayload(payload, this.worldAt(null));
      } catch (err) {
        console.error('[clipboard] placePayload threw:', err);
      }
    };

    this.onDrop = async (e: DragEvent): Promise<void> => {
      e.preventDefault();
      const file = e.dataTransfer?.files[0];
      if (!file) return;
      const payload = detectDrop(file);
      if (!payload) return;
      try {
        await this.placePayload(payload, this.worldAt(e));
      } catch (err) {
        console.error('[clipboard] drop placePayload threw:', err);
      }
    };

    this.onDragOver = (e: DragEvent): void => {
      e.preventDefault();
    };

    window.addEventListener('copy', this.onCopy);
    window.addEventListener('paste', this.onPaste);
    context.canvas.addEventListener('drop', this.onDrop);
    context.canvas.addEventListener('dragover', this.onDragOver);
  }

  /**
   * World-space landing point. `null` → canvas centre (paste path, which has
   * no cursor). Otherwise → the event's cursor position, in world coords.
   */
  private worldAt(e: { clientX: number; clientY: number } | null): { x: number; y: number } {
    const rect = this.context.canvas.getBoundingClientRect();
    const viewport = this.context.state.getViewport();
    const x = e ? e.clientX - rect.left : rect.width / 2;
    const y = e ? e.clientY - rect.top : rect.height / 2;
    return screenToWorld(x, y, viewport);
  }

  private async payloadToNode(payload: Exclude<Payload, { kind: 'internal' }>): Promise<BaseNode> {
    switch (payload.kind) {
      case 'svg-text': {
        const { tree } = await parseSvg(payload.text);
        return tree;
      }
      case 'svg-file': {
        const text = await payload.file.text();
        const { tree } = await parseSvg(text);
        return tree;
      }
      case 'image-file': {
        const [src, { width, height }] = await Promise.all([
          readFileAsDataURL(payload.file),
          getImageDimensions(payload.file),
        ]);
        const viewport = this.context.state.getViewport();
        const maxSize = screenDistanceToWorld(DEFAULT_IMAGE_SIZE_PX, viewport);
        // The 0,0 position is overwritten by insertAtWorldPoint; we just need
        // a correctly-sized image node here.
        return createImageNode(src, width, height, 0, 0, maxSize);
      }
    }
  }

  private async placePayload(payload: Payload, world: { x: number; y: number }): Promise<void> {
    const state = this.context.state;
    if (payload.kind === 'internal') {
      await state.commit(COMMIT_LABEL.internal, () => {
        const newIds = pasteNodeIds(this.context, payload.nodeIds);
        if (newIds.length > 0) state.select(newIds);
      });
      return;
    }
    const node = await this.payloadToNode(payload);
    await state.commit(COMMIT_LABEL[payload.kind], () => {
      insertAtWorldPoint(state.getGraph(), node, world.x, world.y);
      state.select([node.id]);
    });
  }

  destroy(): void {
    window.removeEventListener('copy', this.onCopy);
    window.removeEventListener('paste', this.onPaste);
    this.context.canvas.removeEventListener('drop', this.onDrop);
    this.context.canvas.removeEventListener('dragover', this.onDragOver);
  }
}
