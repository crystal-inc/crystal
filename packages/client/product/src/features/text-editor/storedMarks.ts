import type { Mark } from 'prosemirror-model';
import {
  buildTextCreationMarks,
  type TextCreationProperties,
  type TextPreset,
} from '@repo/engine/nodes';

export function buildTextStoredMarks(
  preset: TextPreset,
  creationProperties?: TextCreationProperties,
): Mark[] {
  return buildTextCreationMarks(preset, creationProperties);
}
