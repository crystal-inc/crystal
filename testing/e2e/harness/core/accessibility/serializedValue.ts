interface SerializedValueElement {
  getAttribute(name: string): Promise<string | null>;
}

export async function readSerializedValue<Value>(
  element: SerializedValueElement,
  parse: (serialized: string) => Value,
): Promise<Value> {
  const serialized = await element.getAttribute('value');
  if (serialized === null || serialized.length === 0) {
    throw new Error('Serialized value attribute is missing');
  }
  return parse(serialized);
}
