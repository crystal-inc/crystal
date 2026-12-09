import { describe, expect, it } from 'vitest';
import { materializePropertyOverrideOnNode } from '../../src/nodes/propertySchema/accessors';
import { createTestNode } from '../../src/testing';
import {
  readPlainText,
  setPlainTextOnYFragment,
} from '../../src/nodes/text/plainText';
import type { SerializedPropertyValue } from '../../src/scene/componentIdentity';

const CONTENT = { kind: 'text-field', field: 'content' } as const;

function label(text: string) {
  const node = createTestNode('text');
  setPlainTextOnYFragment(node.components.text!.doc, text);
  return node;
}

function content(value: string): SerializedPropertyValue {
  return { kind: 'value', value } as SerializedPropertyValue;
}

describe('text-field override materialization', () => {
  it('returns the same text value for the same source and override', () => {
    const source = label('Base');
    const first = materializePropertyOverrideOnNode(
      source,
      CONTENT,
      content('Hello'),
    );
    const again = materializePropertyOverrideOnNode(
      source,
      CONTENT,
      content('Hello'),
    );

    // Identity is what lets text measurement recognise an occurrence it has
    // already measured instead of re-flattening a fresh clone every resolve.
    expect(again.components.text).toBe(first.components.text);
    expect(readPlainText(first.components.text!.doc)).toBe('Hello');
    expect(readPlainText(source.components.text!.doc)).toBe('Base');
  });

  it('builds a new value when the override or the source changes', () => {
    const source = label('Base');
    const hello = materializePropertyOverrideOnNode(
      source,
      CONTENT,
      content('Hello'),
    );
    const other = materializePropertyOverrideOnNode(
      source,
      CONTENT,
      content('Other'),
    );
    const edited = label('Base');
    const fromEdited = materializePropertyOverrideOnNode(
      edited,
      CONTENT,
      content('Hello'),
    );

    expect(other.components.text).not.toBe(hello.components.text);
    expect(readPlainText(other.components.text!.doc)).toBe('Other');
    expect(fromEdited.components.text).not.toBe(hello.components.text);
  });
});
