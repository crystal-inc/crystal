import * as Y from 'yjs';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { textSchema } from './schema';
import type { TextPreset } from '../presets';
import type { TextCreationProperties } from './textCreationProperties';
import { buildTextCreationMarks } from './buildTextCreationMarks';

/**
 * Hydrate a Y.XmlFragment with the initial PM doc for a new text node.
 *
 * The initial doc has one empty paragraph carrying the preset's paragraph attrs.
 * Run-level marks live in the editor's `storedMarks` (set at editor-mount time
 * from the same preset plus optional creation snapshot), NOT in the fragment —
 * empty PM text can't carry marks. The first character typed picks up
 * storedMarks; subsequent characters inherit from the previous (PM's default
 * behavior).
 *
 * The caller owns the Y.XmlFragment (typically obtained via `ydoc.get(name, Y.XmlFragment)`)
 * and is responsible for the surrounding Yjs transaction.
 */
export function createInitialTextDoc(
  preset: TextPreset,
  fragment: Y.XmlFragment,
  creationProperties?: TextCreationProperties,
  initialText = '',
): void {
  const content =
    initialText.length === 0
      ? undefined
      : textSchema.text(
          initialText,
          buildTextCreationMarks(preset, creationProperties),
        );
  const docNode = textSchema.nodes.doc!.create(null, [
    textSchema.nodes.paragraph!.create(
      {
        textAlign:
          creationProperties?.horizontalAlignment ?? preset.paragraph.textAlign,
        paragraphSpacing: preset.paragraph.paragraphSpacing,
        paragraphIndent: preset.paragraph.paragraphIndent,
      },
      content,
    ),
  ]);
  prosemirrorJSONToYXmlFragment(textSchema, docNode.toJSON(), fragment);
}
