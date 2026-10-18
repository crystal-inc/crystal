import { describe, expect, it } from 'vitest';
import { __resetForMeasurement } from '@/testing';
import { useFocusModeStore } from '@/features/focus-mode/core/stores/focusMode';
import { useFocusTwinReportStore } from '@/features/focus-mode/core/stores/focusTwinReport';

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

describe('__resetForMeasurement — twin report', () => {
  it('returns the twin report store to its initial state', () => {
    useFocusTwinReportStore
      .getState()
      .addDiagnostic({ entryId: 'e', nodeId: 'n', message: 'm' });
    __resetForMeasurement();
    expect(useFocusTwinReportStore.getState()).toMatchObject({
      status: 'idle',
      diagnostics: [],
      patchFailures: [],
    });
  });
});
