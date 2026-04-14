export type { Theme } from '@/shared/types/theme';

export type BackgroundPattern = 'dotted' | 'plain';

export interface BackgroundOptions {
  pattern: BackgroundPattern;
  color: string;
}
