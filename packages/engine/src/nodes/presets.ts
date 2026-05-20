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
    autoResize: 'auto-width' | 'auto-height' | 'fixed';
    verticalAlign: 'top' | 'middle' | 'bottom';
    maxLines: number | null;
  };
  paragraph: {
    textAlign: 'left' | 'center' | 'right' | 'justify';
    paragraphSpacing: number;
  };
  runs: {
    fontSize: number;
    fontFamily: string;
    fontWeight: number;
    color: string;
    lineHeight: number | 'auto';
    letterSpacing: number;
    textDecoration: 'none' | 'underline' | 'strike' | 'underline-strike';
    textTransform: 'none' | 'uppercase' | 'lowercase' | 'capitalize';
  };
}

export const TEXT_PRESETS: TextPreset[] = [
  {
    id: 'body',
    name: 'Body',
    icon: 'text',
    container: { autoResize: 'auto-width', verticalAlign: 'top', maxLines: null },
    paragraph: { textAlign: 'left', paragraphSpacing: 0 },
    runs: {
      fontSize: 16,
      fontFamily: 'Inter',
      fontWeight: 400,
      color: '#000000',
      lineHeight: 'auto',
      letterSpacing: 0,
      textDecoration: 'none',
      textTransform: 'none',
    },
  },
];

export const DEFAULT_TEXT_PRESET_ID = 'body';

export function getDefaultTextPreset(): TextPreset {
  const p = TEXT_PRESETS.find((preset) => preset.id === DEFAULT_TEXT_PRESET_ID);
  if (!p) throw new Error('TEXT_PRESETS does not include DEFAULT_TEXT_PRESET_ID');
  return p;
}
