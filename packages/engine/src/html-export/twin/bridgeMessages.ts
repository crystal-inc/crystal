import { readTwinBehaviorParams } from './behaviorEntry';
import { readBehaviorNodeRefs } from '../../nodes/behavior';
import { parseResponsiveDocument } from './parseResponsiveDocument';
import type { TwinBehaviorEntry, TwinPatch } from './types';

/**
 * Messages between the live twin (an exported document in a sandboxed iframe)
 * and the editor that hosts it. Everything arriving from the twin crosses a
 * trust boundary: the twin runs authored code, so the host reads it only
 * through `parseTwinToHostMessage`.
 */

export type TwinKeyInput = {
  kind: 'key';
  key: string;
  code: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
};

/**
 * One wheel (or WebKit pinch, as a ctrl-wheel) the twin did not keep for
 * itself alone. `clientX`/`clientY` are in the twin's own CSS px. Only the
 * dominant axis carries a delta — the other is always 0 — so the host never
 * pans sideways while the page scrolls the other way; `canScrollX/Y` still
 * report the page's capacity on both axes.
 */
export type TwinWheelInput = {
  kind: 'wheel';
  deltaX: number;
  deltaY: number;
  deltaMode: 0 | 1 | 2;
  clientX: number;
  clientY: number;
  ctrlKey: boolean;
  metaKey: boolean;
  canScrollX: boolean;
  canScrollY: boolean;
};

/**
 * Where one occurrence is drawn in the twin: its `.crystal-node`'s
 * `data-crystal-key` / `data-crystal-id`, and `quad` — the four corners of the
 * box it paints, its `.crystal-body` (top-left, top-right, bottom-right,
 * bottom-left, each `x, y`) in the twin's own CSS px, with the body's own
 * transform (a behavior's hover lift) and every ancestor's included.
 */
export type TwinOccurrenceQuad = {
  key: string;
  nodeId: string;
  quad: [number, number, number, number, number, number, number, number];
};

export type TwinToHostMessage =
  | { type: 'crystal:ready' }
  | { type: 'crystal:navigate'; frameId: string; entryId: string }
  | { type: 'crystal:back' }
  | {
      type: 'crystal:diagnostic';
      entryId: string;
      nodeId: string;
      message: string;
    }
  | { type: 'crystal:patch-failed'; message: string }
  | { type: 'crystal:input'; input: TwinKeyInput | TwinWheelInput }
  /**
   * A primary-modifier click (Cmd on Apple platforms, Ctrl elsewhere — the
   * canvas's deep select) landed in this occurrence: `key` is the nearest
   * `.crystal-node`'s `data-crystal-key`, `nodeId` its `data-crystal-id`. The
   * page never saw the click.
   */
  | { type: 'crystal:select'; key: string; nodeId: string }
  /**
   * The twin's view of the select modifier (the one `crystal:select` reads)
   * changed: pressed or released while the twin had focus, seen on a pointer
   * move, or dropped because the twin lost focus or was hidden.
   */
  | { type: 'crystal:modifier'; primary: boolean }
  /**
   * The canvas's pan modifier (Space) went down or up while the twin had
   * focus, or was dropped because the twin lost focus or was hidden. Never
   * posted for a Space typed into a field or pressed on a control Space
   * activates. While it is held the host lets presses through to the canvas.
   */
  | { type: 'crystal:pan-hold'; held: boolean }
  /**
   * One step of a middle-button drag that began in the twin: how far the
   * pointer moved, in screen px (`screenX` / `screenY` deltas, so the twin
   * moving under a still pointer is no movement). The host pans the canvas
   * by it, as a middle drag on the canvas does. The page never saw the drag.
   */
  | { type: 'crystal:pan'; dx: number; dy: number }
  /**
   * While inspecting: the occurrence under the pointer (the nearest
   * `.crystal-node`, as `crystal:select` would pick it) and every drawn
   * occurrence of the keys the host asked for. Posted at most once per
   * animation frame, and only when something moved.
   */
  | {
      type: 'crystal:inspect-geometry';
      hover: TwinOccurrenceQuad | null;
      selection: TwinOccurrenceQuad[];
    };

/** UTF-16 length caps for strings and the magnitude cap for wheel numbers. */
export const TWIN_MESSAGE_LIMITS = {
  id: 256,
  message: 2000,
  key: 64,
  /** An occurrence key: a node id, or an instance id plus a layer number. */
  occurrence: 512,
  delta: 1_000_000,
  /** Occurrence keys one `crystal:inspect` may ask for, and quads one answer may carry. */
  inspect: 256,
} as const;

/** Thrown inside the parser only; never escapes it. */
const INVALID = Symbol('invalid');

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw INVALID;
  return value as Record<string, unknown>;
}

function text(value: unknown, max: number, allowEmpty: boolean): string {
  if (typeof value !== 'string' || value.length > max) throw INVALID;
  if (!allowEmpty && value.length === 0) throw INVALID;
  return value;
}

function flag(value: unknown): boolean {
  if (typeof value !== 'boolean') throw INVALID;
  return value;
}

function bounded(value: unknown): number {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    Math.abs(value) > TWIN_MESSAGE_LIMITS.delta
  )
    throw INVALID;
  return value;
}

function parseQuad(value: unknown): TwinOccurrenceQuad {
  const occurrence = record(value);
  const key = text(occurrence.key, TWIN_MESSAGE_LIMITS.occurrence, false);
  const nodeId = text(occurrence.nodeId, TWIN_MESSAGE_LIMITS.id, false);
  const raw = occurrence.quad;
  if (!Array.isArray(raw) || raw.length !== 8) throw INVALID;
  const quad = (raw as unknown[]).map(bounded) as TwinOccurrenceQuad['quad'];
  return { key, nodeId, quad };
}

/** A bounded array, each element read by `item`. */
function list<T>(
  value: unknown,
  max: number,
  item: (value: unknown) => T,
): T[] {
  if (!Array.isArray(value) || value.length > max) throw INVALID;
  return (value as unknown[]).map(item);
}

function parseInput(value: unknown): TwinKeyInput | TwinWheelInput {
  const input = record(value);
  const kind = input.kind;
  if (kind === 'key') {
    const key = text(input.key, TWIN_MESSAGE_LIMITS.key, false);
    const code = text(input.code, TWIN_MESSAGE_LIMITS.key, true);
    const metaKey = flag(input.metaKey);
    const ctrlKey = flag(input.ctrlKey);
    const altKey = flag(input.altKey);
    const shiftKey = flag(input.shiftKey);
    return { kind, key, code, metaKey, ctrlKey, altKey, shiftKey };
  }
  if (kind === 'wheel') {
    const deltaX = bounded(input.deltaX);
    const deltaY = bounded(input.deltaY);
    const deltaMode = input.deltaMode;
    if (deltaMode !== 0 && deltaMode !== 1 && deltaMode !== 2) throw INVALID;
    const clientX = bounded(input.clientX);
    const clientY = bounded(input.clientY);
    const ctrlKey = flag(input.ctrlKey);
    const metaKey = flag(input.metaKey);
    const canScrollX = flag(input.canScrollX);
    const canScrollY = flag(input.canScrollY);
    return {
      kind,
      deltaX,
      deltaY,
      deltaMode,
      clientX,
      clientY,
      ctrlKey,
      metaKey,
      canScrollX,
      canScrollY,
    };
  }
  throw INVALID;
}

/**
 * A fresh message holding only the known fields of `data`, or null when it is
 * not exactly one valid message. Total: never throws, whatever `data` is
 * (hostile getters and proxies included); each field is read once.
 */
export function parseTwinToHostMessage(
  data: unknown,
): TwinToHostMessage | null {
  try {
    const message = record(data);
    const type = message.type;
    switch (type) {
      case 'crystal:ready':
      case 'crystal:back':
        return { type };
      case 'crystal:navigate': {
        const frameId = text(message.frameId, TWIN_MESSAGE_LIMITS.id, false);
        const entryId = text(message.entryId, TWIN_MESSAGE_LIMITS.id, true);
        return { type, frameId, entryId };
      }
      case 'crystal:diagnostic': {
        const entryId = text(message.entryId, TWIN_MESSAGE_LIMITS.id, true);
        const nodeId = text(message.nodeId, TWIN_MESSAGE_LIMITS.id, true);
        const body = text(message.message, TWIN_MESSAGE_LIMITS.message, true);
        return { type, entryId, nodeId, message: body };
      }
      case 'crystal:patch-failed': {
        const body = text(message.message, TWIN_MESSAGE_LIMITS.message, true);
        return { type, message: body };
      }
      case 'crystal:input':
        return { type, input: parseInput(message.input) };
      case 'crystal:select': {
        const key = text(message.key, TWIN_MESSAGE_LIMITS.occurrence, false);
        const nodeId = text(message.nodeId, TWIN_MESSAGE_LIMITS.id, false);
        return { type, key, nodeId };
      }
      case 'crystal:modifier':
        return { type, primary: flag(message.primary) };
      case 'crystal:pan-hold':
        return { type, held: flag(message.held) };
      case 'crystal:pan':
        return { type, dx: bounded(message.dx), dy: bounded(message.dy) };
      case 'crystal:inspect-geometry': {
        const rawHover = message.hover;
        const hover = rawHover === null ? null : parseQuad(rawHover);
        const selection = list(
          message.selection,
          TWIN_MESSAGE_LIMITS.inspect,
          parseQuad,
        );
        return { type, hover, selection };
      }
      default:
        return null;
    }
  } catch {
    return null;
  }
}

export type HostToTwinMessage =
  | { type: 'crystal:patch'; patch: TwinPatch }
  | { type: 'crystal:viewport'; width: number; height: number }
  /**
   * Inspect mode: while `on`, the twin reports `crystal:inspect-geometry` for
   * the occurrence under the pointer and for every occurrence of `keys` (the
   * host's selection), and shows the default arrow cursor. Off, it reports
   * nothing and the page looks and behaves as without it.
   */
  | { type: 'crystal:inspect'; on: boolean; keys: string[] };

/** UTF-16 cap for every string field of a patch. */
export const MAX_TWIN_PATCH_CHARS = 33_554_432;
/** Largest viewport side, in CSS px. */
export const MAX_TWIN_VIEWPORT = 16_384;

function patchText(value: unknown): string {
  return text(value, MAX_TWIN_PATCH_CHARS, true);
}

function viewportSide(value: unknown): number {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value <= 0 ||
    value > MAX_TWIN_VIEWPORT
  )
    throw INVALID;
  return value;
}

function parseEntry(value: unknown): TwinBehaviorEntry {
  const entry = record(value);
  const entryId = text(entry.entryId, MAX_TWIN_PATCH_CHARS, false);
  const nodeId = patchText(entry.nodeId);
  const js = patchText(entry.js);
  const enabled = flag(entry.enabled);
  const params =
    entry.params === undefined
      ? undefined
      : readTwinBehaviorParams(entry.params);
  const nodeRefs =
    entry.nodeRefs === undefined
      ? undefined
      : readBehaviorNodeRefs(entry.nodeRefs);
  if (params === null || nodeRefs === null) throw INVALID;
  return {
    entryId,
    nodeId,
    js,
    enabled,
    ...(params === undefined ? {} : { params }),
    ...(nodeRefs === undefined ? {} : { nodeRefs }),
  };
}

function parsePatch(value: unknown): TwinPatch {
  const patch = record(value);
  const bodyHtml = patchText(patch.bodyHtml);
  const lookCss = patchText(patch.lookCss);
  const behaviorCss = patchText(patch.behaviorCss);
  const rawModel = patch.model;
  const model = rawModel === null ? null : parseResponsiveDocument(rawModel);
  if (rawModel !== null && model === null) throw INVALID;
  const rawEntries = patch.entries;
  if (!Array.isArray(rawEntries)) throw INVALID;
  const entries = (rawEntries as unknown[]).map(parseEntry);
  return { bodyHtml, lookCss, behaviorCss, model, entries };
}

/**
 * A fresh message holding only the known fields of `data`, or null when it is
 * not exactly one valid host → twin message. Total: never throws, whatever
 * `data` is. The twin calls it only for messages from its parent window.
 */
export function parseHostToTwinMessage(
  data: unknown,
): HostToTwinMessage | null {
  try {
    const message = record(data);
    const type = message.type;
    switch (type) {
      case 'crystal:patch':
        return { type, patch: parsePatch(message.patch) };
      case 'crystal:viewport': {
        const width = viewportSide(message.width);
        const height = viewportSide(message.height);
        return { type, width, height };
      }
      case 'crystal:inspect': {
        const on = flag(message.on);
        const keys = list(message.keys, TWIN_MESSAGE_LIMITS.inspect, (key) =>
          text(key, TWIN_MESSAGE_LIMITS.occurrence, false),
        );
        return { type, on, keys };
      }
      default:
        return null;
    }
  } catch {
    return null;
  }
}
