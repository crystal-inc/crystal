import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { InputLatencyReadout } from '@repo/renderer';

import { InputLatencyPanel } from '@/features/editor/devtools/tabs/performance/components/InputLatencyPanel';

afterEach(cleanup);

describe('InputLatencyPanel evidence labels', () => {
  it('separates absolute pixel measurements from native receipt upper bounds', () => {
    const readout: InputLatencyReadout = {
      gestures: [
        {
          gesture: 'drag',
          stats: {
            count: 2,
            p50: 12,
            p95: 12,
            p99: 12,
            min: 12,
            max: 12,
            mean: 12,
          },
          confirmed: 2,
          absoluteConfirmed: 1,
          receiptUpperBounds: 1,
          unconfirmed: {},
          unconfirmedTotal: 0,
        },
      ],
      confirmedTotal: 2,
      absoluteConfirmedTotal: 1,
      receiptUpperBoundTotal: 1,
      unconfirmedTotal: 0,
      worstMs: 12,
      probeMs: 0.25,
      boundedTotal: 2,
    };

    render(<InputLatencyPanel readout={readout} />);

    expect(screen.getByText(/1 absolute/)).toBeTruthy();
    expect(screen.getByText(/1 receipt upper bound/)).toBeTruthy();
    expect(screen.getByText(/2 upper-bound only/)).toBeTruthy();
  });
});
