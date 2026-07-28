import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TEXT_CREATION_DEFAULTS,
  DEFAULT_TEXT_PRESET,
} from '@repo/engine/nodes';
import { buildPresetStoredMarks } from '@/features/text-editor/storedMarks';

describe('buildPresetStoredMarks', () => {
  it('preserves the exact unit-aware defaults from the canonical preset', () => {
    const values = new Map(
      buildPresetStoredMarks(DEFAULT_TEXT_PRESET).map((mark) => [
        mark.type.name,
        mark.attrs.value,
      ]),
    );

    expect(values.get('lineHeight')).toEqual(
      DEFAULT_TEXT_CREATION_DEFAULTS.lineHeight,
    );
    expect(values.get('letterSpacing')).toEqual(
      DEFAULT_TEXT_CREATION_DEFAULTS.letterSpacing,
    );
  });
});
