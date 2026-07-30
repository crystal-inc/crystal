import type { LetterSpacingValue, LineHeightValue } from './text/schema';
import { DEFAULT_TEXT_CREATION_PROPERTIES } from './text/textCreationProperties';

export interface FramePreset {
  name: string;
  width: number;
  height: number;
}

export const FRAME_PRESETS: FramePreset[] = [
  { name: 'iPhone 16', width: 393, height: 852 },
  { name: 'iPhone 16 Pro Max', width: 430, height: 932 },
  { name: 'iPad Pro 11"', width: 834, height: 1194 },
  { name: 'iPad Pro 13"', width: 1024, height: 1366 },
  { name: 'Desktop', width: 1440, height: 900 },
  { name: 'MacBook Pro 14"', width: 1512, height: 982 },
];

export interface TextPreset {
  id: string;
  name: string;
  icon: string;

  container: {
    autoResize: 'fixed' | 'auto-height' | 'auto-width' | 'auto-both';
    verticalAlign: 'top' | 'middle' | 'bottom';
    textTruncation: 'none' | 'ending';
    maxLines: number | null;
    leadingTrim: 'none' | 'cap-height';
    hangingPunctuation: boolean;
    hangingList: boolean;
  };
  paragraph: {
    textAlign: 'left' | 'center' | 'right' | 'justify';
    paragraphSpacing: number;
    paragraphIndent: number;
  };
  runs: {
    fontSize: number;
    fontFamily: string;
    fontWeight: number;
    color: string;
    lineHeight: LineHeightValue;
    letterSpacing: LetterSpacingValue;
    textDecoration: 'none' | 'underline' | 'strike' | 'underline-strike';
    textCase: 'none' | 'upper' | 'lower' | 'title' | 'small-caps';
  };
}

const BODY_PRESET: TextPreset = {
  id: 'body',
  name: 'Body',
  icon: 'text',
  container: {
    autoResize: 'auto-both',
    verticalAlign: DEFAULT_TEXT_CREATION_PROPERTIES.verticalAlignment,
    textTruncation: 'none',
    maxLines: null,
    leadingTrim: 'none',
    hangingPunctuation: false,
    hangingList: false,
  },
  paragraph: {
    textAlign: DEFAULT_TEXT_CREATION_PROPERTIES.horizontalAlignment,
    paragraphSpacing: 0,
    paragraphIndent: 0,
  },
  runs: {
    fontSize: DEFAULT_TEXT_CREATION_PROPERTIES.fontSize,
    fontFamily: DEFAULT_TEXT_CREATION_PROPERTIES.fontFamily,
    fontWeight: DEFAULT_TEXT_CREATION_PROPERTIES.fontWeight,
    color: '#000000',
    lineHeight: DEFAULT_TEXT_CREATION_PROPERTIES.lineHeight,
    letterSpacing: DEFAULT_TEXT_CREATION_PROPERTIES.letterSpacing,
    textDecoration: 'none',
    textCase: 'none',
  },
};

/**
 * All available text presets. Iteration surface for the picker / preset-grid
 * UI once those land. Today there's just `BODY_PRESET`; new presets append
 * here without touching consumers that only need the default.
 */
export const TEXT_PRESETS: readonly TextPreset[] = [BODY_PRESET];

/**
 * The preset used when creating a fresh text node or as the editor's
 * baseline stored marks. Direct reference (not a runtime lookup) — TS
 * proves the preset exists; no `find` + `throw` machinery against a
 * self-inflicted wound (someone deleting the entry from the array).
 *
 * New text may provide an explicit session-scoped `TextCreationProperties`
 * snapshot through the factory. Named presets remain an independent surface:
 * they supply all ordinary, non-sticky text properties.
 */
export const DEFAULT_TEXT_PRESET: TextPreset = BODY_PRESET;
export const DEFAULT_TEXT_PRESET_ID = BODY_PRESET.id;
