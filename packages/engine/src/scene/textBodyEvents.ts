import * as Y from 'yjs';
import { shallowEqual } from '../utils/equality';

/**
 * What one Yjs event inside a text body did, in the `textBody` change-fact
 * vocabulary: whether content was inserted or removed, and which formatting
 * keys (mark attributes on retained or inserted runs, element attributes of
 * paragraphs / list items) changed.
 *
 * The ONE reading of a body event, shared by a legacy body nested in the node
 * map (`observerBatch.copyChangeFacts`) and a body document of its own
 * (`textBodyStore.ts`), so both report an edit identically.
 */
export interface TextBodyEventEffect {
  content: boolean;
  readonly formats: Set<string>;
}

export function createTextBodyEventEffect(): TextBodyEventEffect {
  return { content: false, formats: new Set() };
}

/** What one event did to the children of its type. */
export interface ChildChanges {
  readonly content: boolean;
  readonly formats: ReadonlySet<string>;
}

/**
 * What `event` did to a text's words and their formats, as `event.delta` says.
 * Reading that delta (`event.changes` of a text reads it too) also deletes the
 * formats it finds repeated, which takes a peer's format out of the body where
 * both gave the same words one. This only reads.
 */
function textChanges(event: Y.YTextEvent): ChildChanges {
  let content = false;
  const formats = new Set<string>();
  /** The formats at this point of the text, now and before the event. */
  const current = new Map<string, unknown>();
  const previous = new Map<string, unknown>();
  /** The formats the event changed on words that stay. */
  const changed = new Map<string, unknown>();
  const change = (key: string, value: unknown, was: unknown) => {
    if (shallowEqual(value, was)) changed.delete(key);
    else changed.set(key, value);
  };
  for (let item = event.target._start; item !== null; item = item.right) {
    const added = event.adds(item);
    const removed = event.deletes(item);
    if (item.content instanceof Y.ContentFormat) {
      const { key, value } = item.content;
      const now = current.get(key) ?? null;
      if (added) {
        if (!removed && !shallowEqual(now, value))
          change(key, value, previous.get(key) ?? null);
      } else if (removed) {
        previous.set(key, value);
        if (!shallowEqual(now, value)) changed.set(key, now);
      } else if (!item.deleted) {
        previous.set(key, value);
        if (changed.has(key) && !shallowEqual(changed.get(key), value))
          change(key, value, null);
      }
      if (!item.deleted) current.set(key, value);
    } else if (added) {
      if (removed || !item.countable) continue;
      content = true;
      for (const [key, value] of current) if (value !== null) formats.add(key);
    } else if (removed) {
      content = true;
    } else if (!item.deleted) {
      for (const key of changed.keys()) formats.add(key);
    }
  }
  return { content, formats };
}

/** What `event` did to the children of its type, a text or any sequence. */
export function childChanges(
  event: Y.YEvent<Y.AbstractType<unknown>>,
): ChildChanges {
  if (event instanceof Y.YTextEvent) return textChanges(event);
  return {
    content: event.changes.delta.some(
      (part) => part.insert !== undefined || part.delete !== undefined,
    ),
    formats: new Set(),
  };
}

/** Fold one body event into `effect`. */
export function addTextBodyEvent(
  effect: TextBodyEventEffect,
  event: Y.YEvent<Y.AbstractType<unknown>>,
): void {
  for (const key of event.keys.keys()) effect.formats.add(key);
  const { content, formats } = childChanges(event);
  if (content) effect.content = true;
  for (const key of formats) effect.formats.add(key);
}
