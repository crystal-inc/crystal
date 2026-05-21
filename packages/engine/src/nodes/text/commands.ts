import type { Command } from 'prosemirror-state';
import { toggleMark } from 'prosemirror-commands';
import { textSchema } from './schema';

export const toggleBold: Command = (state, dispatch) => {
  const current = state.storedMarks ?? state.selection.$from.marks();
  const existing = current.find(m => m.type === textSchema.marks.fontWeight);
  const isBold = (existing?.attrs.value ?? 400) >= 600;
  return toggleMark(textSchema.marks.fontWeight, {
    value: isBold ? 400 : 700,
    variableRef: null,
  })(state, dispatch);
};

export const toggleItalic: Command = (state, dispatch) => {
  const current = state.storedMarks ?? state.selection.$from.marks();
  const existing = current.find(m => m.type === textSchema.marks.fontStyle);
  const isItalic = (existing?.attrs.value ?? 'normal') === 'italic';
  return toggleMark(textSchema.marks.fontStyle, {
    value: isItalic ? 'normal' : 'italic',
    variableRef: null,
  })(state, dispatch);
};

export const toggleUnderline: Command = (state, dispatch) => {
  const current = state.storedMarks ?? state.selection.$from.marks();
  const existing = current.find(m => m.type === textSchema.marks.textDecoration);
  const currentValue = existing?.attrs.value ?? 'none';
  let next: string;
  switch (currentValue) {
    case 'underline':        next = 'none';             break;
    case 'strike':           next = 'underline-strike'; break;
    case 'underline-strike': next = 'strike';           break;
    default:                 next = 'underline';        break;
  }
  return toggleMark(textSchema.marks.textDecoration, { value: next, variableRef: null })(state, dispatch);
};

export const toggleStrike: Command = (state, dispatch) => {
  const current = state.storedMarks ?? state.selection.$from.marks();
  const existing = current.find(m => m.type === textSchema.marks.textDecoration);
  const currentValue = existing?.attrs.value ?? 'none';
  let next: string;
  switch (currentValue) {
    case 'strike':           next = 'none';             break;
    case 'underline':        next = 'underline-strike'; break;
    case 'underline-strike': next = 'underline';        break;
    default:                 next = 'strike';           break;
  }
  return toggleMark(textSchema.marks.textDecoration, { value: next, variableRef: null })(state, dispatch);
};
