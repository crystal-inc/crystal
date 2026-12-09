import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import { createInitialTextDoc } from '../../../src/nodes/text/createInitialTextDoc';
import { TEXT_PRESETS } from '../../../src/nodes/presets';
import { DEFAULT_TEXT_CREATION_PROPERTIES } from '../../../src/nodes/text/textCreationProperties';

describe('createInitialTextDoc', () => {
  it('returns a Y.XmlFragment seeded with one paragraph carrying preset attrs', () => {
    // Y.XmlFragments must be attached to a Y.Doc to be usable.
    const ydoc = new Y.Doc();
    const fragment = ydoc.get('text-doc', Y.XmlFragment);
    const preset = TEXT_PRESETS[0]!;
    createInitialTextDoc(preset, fragment);

    const json = yXmlFragmentToProsemirrorJSON(fragment);
    expect(json.type).toBe('doc');
    expect(json.content).toHaveLength(1);
    expect(json.content[0].type).toBe('paragraph');
    expect(json.content[0].attrs.textAlign).toBe(preset.paragraph.textAlign);
    expect(json.content[0].attrs.paragraphSpacing).toBe(
      preset.paragraph.paragraphSpacing,
    );
  });

  it('overrides only the sticky paragraph value from explicit creation properties', () => {
    const ydoc = new Y.Doc();
    const fragment = ydoc.get('text-doc', Y.XmlFragment);
    const preset = TEXT_PRESETS[0]!;

    createInitialTextDoc(preset, fragment, {
      ...DEFAULT_TEXT_CREATION_PROPERTIES,
      horizontalAlignment: 'center',
    });

    const paragraph = yXmlFragmentToProsemirrorJSON(fragment).content[0];
    expect(paragraph.attrs.textAlign).toBe('center');
    expect(paragraph.attrs.paragraphSpacing).toBe(
      preset.paragraph.paragraphSpacing,
    );
    expect(paragraph.attrs.paragraphIndent).toBe(
      preset.paragraph.paragraphIndent,
    );
  });
});
