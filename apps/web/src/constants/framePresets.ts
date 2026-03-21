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
