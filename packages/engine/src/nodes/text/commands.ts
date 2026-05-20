import type { Command } from 'prosemirror-state';
import { toggleMark } from 'prosemirror-commands';
import { textSchema } from '@repo/engine/nodes/text/schema';

export const toggleBold: Command = (state, dispatch) => {
  const current = state.storedMarks ?? state.selection.$from.marks();
  const existing = current.find(m => m.type === textSchema.marks.fontWeight);
  const isBold = (existing?.attrs.value ?? 400) >= 600;
  const mark = textSchema.marks.fontWeight.create({
    value: isBold ? 400 : 700,
    variableRef: null,
  });
  return toggleMark(textSchema.marks.fontWeight, mark.attrs)(state, dispatch);
};

export const toggleUnderline: Command = (state, dispatch) => {
  const current = state.storedMarks ?? state.selection.$from.marks();
  const existing = current.find(m => m.type === textSchema.marks.textDecoration);
  const has = existing?.attrs.value === 'underline' || existing?.attrs.value === 'underline-strike';
  const next = has ? 'none' : 'underline';
  return toggleMark(textSchema.marks.textDecoration, { value: next, variableRef: null })(state, dispatch);
};

export const toggleStrike: Command = (state, dispatch) => {
  const current = state.storedMarks ?? state.selection.$from.marks();
  const existing = current.find(m => m.type === textSchema.marks.textDecoration);
  const has = existing?.attrs.value === 'strike' || existing?.attrs.value === 'underline-strike';
  const next = has ? 'none' : 'strike';
  return toggleMark(textSchema.marks.textDecoration, { value: next, variableRef: null })(state, dispatch);
};
