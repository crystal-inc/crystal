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
  | { type: 'crystal:input'; input: TwinKeyInput | TwinWheelInput };

/** UTF-16 length caps for strings and the magnitude cap for wheel numbers. */
export const TWIN_MESSAGE_LIMITS = {
  id: 256,
  message: 2000,
  key: 64,
  delta: 1_000_000,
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
      default:
        return null;
    }
  } catch {
    return null;
  }
}
