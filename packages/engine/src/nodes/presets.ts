import type { LetterSpacingValue, LineHeightValue } from './text/schema';
import { DEFAULT_TEXT_CREATION_DEFAULTS } from './text/textCreationDefaults';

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
    verticalAlign: DEFAULT_TEXT_CREATION_DEFAULTS.verticalAlignment,
    textTruncation: 'none',
    maxLines: null,
    leadingTrim: 'none',
    hangingPunctuation: false,
    hangingList: false,
  },
  paragraph: {
    textAlign: DEFAULT_TEXT_CREATION_DEFAULTS.horizontalAlignment,
    paragraphSpacing: 0,
    paragraphIndent: 0,
  },
  runs: {
    fontSize: DEFAULT_TEXT_CREATION_DEFAULTS.fontSize,
    fontFamily: DEFAULT_TEXT_CREATION_DEFAULTS.fontFamily,
    fontWeight: DEFAULT_TEXT_CREATION_DEFAULTS.fontWeight,
    color: '#000000',
    lineHeight: DEFAULT_TEXT_CREATION_DEFAULTS.lineHeight,
    letterSpacing: DEFAULT_TEXT_CREATION_DEFAULTS.letterSpacing,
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
 * TODO(last-used-text-style): "create-new-text inherits the
 * last edited text's style" — capture a `TextPreset` snapshot whenever
 * the user exits text editing (the product editing store
 * `exitEditing`) and stash it in a session store. The text-tool creation
 * path (`renderer/.../CreationHandler` → `createNode('text')`) then reads
 * `session.lastUsedTextPreset ?? DEFAULT_TEXT_PRESET` so the next new
 * text node inherits the last user-touched typography. Requirements:
 *   1) `createNode('text', { preset?: TextPreset })` accepts an override
 *      (currently the factory hardcodes `DEFAULT_TEXT_PRESET` — see
 *      `nodes/defaults.ts:80`).
 *   2) A snapshot helper reads `node.components.text` + first-paragraph
 *      attrs + first-run marks → `TextPreset`.
 *   3) Session store (web-only — per-tab, not in WorkspaceDoc) tracks
 *      `lastUsedTextPreset: TextPreset | null`.
 * Orthogonal to the TEXT_PRESETS array above — that's the named-styles
 * surface (picker grid); this TODO is the implicit-from-last-edit surface.
 */
export const DEFAULT_TEXT_PRESET: TextPreset = BODY_PRESET;
export const DEFAULT_TEXT_PRESET_ID = BODY_PRESET.id;
