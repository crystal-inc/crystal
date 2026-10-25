import type { Fill } from '@repo/paint';
import type { LetterSpacingValue, LineHeightValue } from './text/schema';
import { DEFAULT_TEXT_CREATION_PROPERTIES } from './text/textCreationProperties';

export type FramePresetGroupId =
  | 'phone'
  | 'tablet'
  | 'desktop'
  | 'presentation'
  | 'watch'
  | 'paper'
  | 'social';

export interface FramePreset {
  /**
   * Stable identity. Names are not unique across the catalog once users can add
   * their own sizes, so lists key and remove on this instead.
   */
  id: string;
  name: string;
  width: number;
  height: number;
}

export interface FramePresetGroup {
  id: FramePresetGroupId;
  label: string;
  presets: readonly FramePreset[];
}

/**
 * The built-in frame sizes, grouped for the "Create Frame" inspector.
 *
 * Paper sizes are CSS px at 72dpi (A4 = 595 × 842), matching how design tools
 * present print formats — not millimetres.
 *
 * User-defined sizes are deliberately absent: those are per-user preferences
 * owned by the product layer, not domain data.
 */
export const FRAME_PRESET_GROUPS: readonly FramePresetGroup[] = [
  {
    id: 'phone',
    label: 'Phone',
    presets: [
      { id: 'iphone-17-pro', name: 'iPhone 17 Pro', width: 402, height: 874 },
      {
        id: 'iphone-17-pro-max',
        name: 'iPhone 17 Pro Max',
        width: 440,
        height: 956,
      },
      { id: 'iphone-16', name: 'iPhone 16', width: 393, height: 852 },
      { id: 'iphone-16-pro', name: 'iPhone 16 Pro', width: 402, height: 874 },
      {
        id: 'iphone-16-pro-max',
        name: 'iPhone 16 Pro Max',
        width: 440,
        height: 956,
      },
      { id: 'iphone-16-plus', name: 'iPhone 16 Plus', width: 430, height: 932 },
      {
        id: 'iphone-14-15-pro-max',
        name: 'iPhone 14 & 15 Pro Max',
        width: 430,
        height: 932,
      },
      {
        id: 'iphone-14-15-pro',
        name: 'iPhone 14 & 15 Pro',
        width: 393,
        height: 852,
      },
      { id: 'iphone-13-14', name: 'iPhone 13 & 14', width: 390, height: 844 },
      { id: 'iphone-14-plus', name: 'iPhone 14 Plus', width: 428, height: 926 },
      { id: 'iphone-13-mini', name: 'iPhone 13 mini', width: 375, height: 812 },
      { id: 'iphone-se', name: 'iPhone SE', width: 320, height: 568 },
      {
        id: 'android-compact',
        name: 'Android Compact',
        width: 412,
        height: 917,
      },
      { id: 'android-phone', name: 'Android phone', width: 360, height: 800 },
    ],
  },
  {
    id: 'tablet',
    label: 'Tablet',
    presets: [
      { id: 'ipad-mini', name: 'iPad mini 8.3"', width: 744, height: 1133 },
      { id: 'ipad-air-11', name: 'iPad Air 11"', width: 820, height: 1180 },
      { id: 'ipad-pro-11', name: 'iPad Pro 11"', width: 834, height: 1194 },
      { id: 'ipad-pro-13', name: 'iPad Pro 13"', width: 1024, height: 1366 },
      { id: 'surface-pro-8', name: 'Surface Pro 8', width: 1440, height: 960 },
      {
        id: 'android-tablet',
        name: 'Android tablet',
        width: 800,
        height: 1280,
      },
    ],
  },
  {
    id: 'desktop',
    label: 'Desktop',
    presets: [
      { id: 'desktop', name: 'Desktop', width: 1440, height: 900 },
      {
        id: 'macbook-air-13',
        name: 'MacBook Air 13"',
        width: 1280,
        height: 832,
      },
      {
        id: 'macbook-pro-14',
        name: 'MacBook Pro 14"',
        width: 1512,
        height: 982,
      },
      {
        id: 'macbook-pro-16',
        name: 'MacBook Pro 16"',
        width: 1728,
        height: 1117,
      },
      { id: 'imac-24', name: 'iMac 24"', width: 1280, height: 720 },
      { id: 'web-1280', name: 'Web 1280', width: 1280, height: 832 },
      { id: 'web-1920', name: 'Web 1920', width: 1920, height: 1080 },
    ],
  },
  {
    id: 'presentation',
    label: 'Presentation',
    presets: [
      { id: 'slide-16-9', name: 'Slide 16:9', width: 1920, height: 1080 },
      { id: 'slide-16-10', name: 'Slide 16:10', width: 1600, height: 1000 },
      { id: 'slide-4-3', name: 'Slide 4:3', width: 1024, height: 768 },
    ],
  },
  {
    id: 'watch',
    label: 'Watch',
    presets: [
      {
        id: 'apple-watch-ultra-49',
        name: 'Apple Watch Ultra 49mm',
        width: 205,
        height: 251,
      },
      {
        id: 'apple-watch-45',
        name: 'Apple Watch 45mm',
        width: 198,
        height: 242,
      },
      {
        id: 'apple-watch-41',
        name: 'Apple Watch 41mm',
        width: 176,
        height: 215,
      },
      {
        id: 'apple-watch-42',
        name: 'Apple Watch 42mm',
        width: 156,
        height: 195,
      },
      {
        id: 'apple-watch-38',
        name: 'Apple Watch 38mm',
        width: 136,
        height: 170,
      },
    ],
  },
  {
    id: 'paper',
    label: 'Paper',
    presets: [
      { id: 'paper-a3', name: 'A3', width: 842, height: 1191 },
      { id: 'paper-a4', name: 'A4', width: 595, height: 842 },
      { id: 'paper-a5', name: 'A5', width: 420, height: 595 },
      { id: 'paper-a6', name: 'A6', width: 297, height: 420 },
      { id: 'paper-letter', name: 'Letter', width: 612, height: 792 },
      { id: 'paper-legal', name: 'Legal', width: 612, height: 1008 },
      { id: 'paper-tabloid', name: 'Tabloid', width: 792, height: 1224 },
      {
        id: 'paper-business-card',
        name: 'Business card',
        width: 252,
        height: 144,
      },
    ],
  },
  {
    id: 'social',
    label: 'Social',
    presets: [
      {
        id: 'instagram-post',
        name: 'Instagram post',
        width: 1080,
        height: 1080,
      },
      {
        id: 'instagram-portrait',
        name: 'Instagram portrait',
        width: 1080,
        height: 1350,
      },
      {
        id: 'instagram-story',
        name: 'Instagram story',
        width: 1080,
        height: 1920,
      },
      { id: 'facebook-post', name: 'Facebook post', width: 1200, height: 630 },
      {
        id: 'facebook-cover',
        name: 'Facebook cover',
        width: 1640,
        height: 856,
      },
      { id: 'x-post', name: 'X post', width: 1600, height: 900 },
      { id: 'x-header', name: 'X header', width: 1500, height: 500 },
      { id: 'linkedin-post', name: 'LinkedIn post', width: 1200, height: 627 },
      {
        id: 'linkedin-banner',
        name: 'LinkedIn banner',
        width: 1584,
        height: 396,
      },
      {
        id: 'youtube-thumbnail',
        name: 'YouTube thumbnail',
        width: 1280,
        height: 720,
      },
      {
        id: 'youtube-banner',
        name: 'YouTube banner',
        width: 2560,
        height: 1440,
      },
      { id: 'tiktok-video', name: 'TikTok video', width: 1080, height: 1920 },
    ],
  },
];

/** Flat view over every built-in group. */
export const FRAME_PRESETS: readonly FramePreset[] =
  FRAME_PRESET_GROUPS.flatMap((group) => group.presets);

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
  fills: Fill[];
  runs: {
    fontSize: number;
    fontFamily: string;
    fontWeight: number;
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
  fills: [
    {
      paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
      opacity: 1,
      visible: true,
    },
  ],
  runs: {
    fontSize: DEFAULT_TEXT_CREATION_PROPERTIES.fontSize,
    fontFamily: DEFAULT_TEXT_CREATION_PROPERTIES.fontFamily,
    fontWeight: DEFAULT_TEXT_CREATION_PROPERTIES.fontWeight,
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
