export type Theme = 'light' | 'dark';

export type BackgroundPattern = 'dotted' | 'plain';

export interface BackgroundOptions {
  pattern: BackgroundPattern;
  color: string;
}
