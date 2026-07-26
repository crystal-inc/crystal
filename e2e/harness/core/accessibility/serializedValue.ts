interface SerializedValueElement {
  getAttribute(name: string): Promise<string | null>;
  getText(): Promise<string>;
}

export interface SerializedValueRead<Value> {
  readonly parsed: Value | null;
  readonly malformed: Error | null;
}

export async function readSerializedValue<Value>(
  element: SerializedValueElement,
  parse: (serialized: string) => Value,
): Promise<SerializedValueRead<Value>> {
  let malformed: Error | null = null;
  for (const read of [
    () => element.getAttribute("value"),
    () => element.getAttribute("aria-valuetext"),
    () => element.getText(),
  ]) {
    let candidate: string | null;
    try {
      candidate = await read();
    } catch {
      continue;
    }
    if (candidate === null || candidate.length === 0) continue;
    try {
      return { parsed: parse(candidate), malformed: null };
    } catch (error: unknown) {
      malformed = error instanceof Error ? error : new Error(String(error));
    }
  }
  return { parsed: null, malformed };
}
