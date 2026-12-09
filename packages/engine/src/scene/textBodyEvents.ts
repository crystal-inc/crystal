import * as Y from 'yjs';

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

/** Element attribute keys of `event` (paragraph / list attributes). */
export function textBodyEventAttributeKeys(
  event: Y.YEvent<Y.AbstractType<unknown>>,
): readonly string[] {
  return [...event.changes.keys.keys()];
}

/** Content and run-format changes of `event`'s delta. */
export function textBodyEventDelta(event: Y.YEvent<Y.AbstractType<unknown>>): {
  readonly inserted: number;
  readonly deleted: number;
  readonly formats: ReadonlySet<string>;
} {
  let inserted = 0;
  let deleted = 0;
  const formats = new Set<string>();
  const delta =
    event instanceof Y.YTextEvent ? event.delta : event.changes.delta;
  for (const part of delta) {
    if (part.insert !== undefined)
      inserted +=
        typeof part.insert === 'string' || Array.isArray(part.insert)
          ? part.insert.length
          : 1;
    deleted += part.delete ?? 0;
    // Only effective retained formatting changes are inputs; cleanup-only
    // events have no delta attributes, and null attributes include removals.
    if (
      (part.retain || part.insert !== undefined) &&
      'attributes' in part &&
      part.attributes
    )
      for (const key of Object.keys(part.attributes)) formats.add(key);
  }
  return { inserted, deleted, formats };
}

/** Fold one body event into `effect`. */
export function addTextBodyEvent(
  effect: TextBodyEventEffect,
  event: Y.YEvent<Y.AbstractType<unknown>>,
): void {
  for (const key of textBodyEventAttributeKeys(event)) effect.formats.add(key);
  const { inserted, deleted, formats } = textBodyEventDelta(event);
  if (inserted > 0 || deleted > 0) effect.content = true;
  for (const key of formats) effect.formats.add(key);
}
