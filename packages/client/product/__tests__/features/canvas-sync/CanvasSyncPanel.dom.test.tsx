/**
 * The panel on a shell WITHOUT a local bridge.
 *
 * The DOM host installs a `ClientHost` with no optional capabilities, which is
 * exactly the browser build's shape — so this pins the never-silent half of the
 * optional-capability idiom: absent means explained, not hidden and not broken.
 */

import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CanvasSyncPanel, useCanvasSync } from '@/features/canvas-sync';
import { renderWithDoc } from '@test/_test-utils';

/** Reads the hook's answer out where the DOM can be asked about it. */
function UnavailabilityProbe() {
  return <pre>{JSON.stringify(useCanvasSync().unavailable)}</pre>;
}

describe('CanvasSyncPanel without a local bridge', () => {
  it('says the desktop app is needed instead of offering a button that cannot connect', async () => {
    await renderWithDoc(<CanvasSyncPanel />);

    expect(screen.getByText(/desktop app/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /start canvas sync/i })).toBeNull();
  });

  it('reports the unavailability as a typed reason, not as a missing feature', async () => {
    // A boolean could only hide a control. What the surface needs is something
    // it can SAY, and something a future second reason can be told apart from.
    const { container } = await renderWithDoc(<UnavailabilityProbe />);

    expect(JSON.parse(container.textContent ?? 'null')).toMatchObject({
      reason: 'ShellCannotListen',
      detail: expect.stringContaining('listen for a local connection') as unknown,
    });
  });
});
