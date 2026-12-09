import { describe, expect, it } from 'vitest';
import {
  escapeMarkers,
  unescapeMarkers,
} from '@/features/canvas-autocomplete/window/markers';

describe('markers', () => {
  it('escapes every <| sequence and round-trips back', () => {
    const text = 'Say <|cursor|> and <|edit_diff_history|> here';
    const escaped = escapeMarkers(text);
    expect(escaped).not.toContain('<|');
    expect(escaped).toBe(
      'Say \\u003c|cursor|> and \\u003c|edit_diff_history|> here',
    );
    expect(unescapeMarkers(escaped)).toBe(text);
  });
  it('leaves an already escaped sequence alone', () => {
    expect(escapeMarkers('\\u003c|x')).toBe('\\u003c|x');
  });
});
