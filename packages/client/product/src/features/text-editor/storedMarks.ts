import type { Mark } from 'prosemirror-model';
import {
  buildTextCreationMarks,
  type TextCreationDefaults,
  type TextPreset,
} from '@repo/engine/nodes';

export function buildTextStoredMarks(
  preset: TextPreset,
  creationDefaults?: TextCreationDefaults,
): Mark[] {
  return buildTextCreationMarks(preset, creationDefaults);
}
