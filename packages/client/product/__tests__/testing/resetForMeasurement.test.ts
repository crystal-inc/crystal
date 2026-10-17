import { describe, expect, it } from 'vitest';
import { __resetForMeasurement } from '@/testing';
import { useFocusModeStore } from '@/features/focus-mode/core/stores/focusMode';

describe('__resetForMeasurement', () => {
  it('returns the focus store to its initial state', () => {
    useFocusModeStore.getState().enter('f');
    useFocusModeStore.getState().navigate('g');
    useFocusModeStore.setState({ device: 'ipad-pro-11' });
    __resetForMeasurement();
    expect(useFocusModeStore.getState()).toMatchObject({
      frameId: null,
      device: 'full',
      history: [],
    });
  });
});
