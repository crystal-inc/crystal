import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { request, subscribe, getSnapshot, serializeCandidateRenderStatus } =
  vi.hoisted(() => {
    const snapshot = {
      status: {
        schemaVersion: 1 as const,
        state: 'succeeded' as const,
        runId: 3,
        scenario: 'capability-corpus' as const,
        artifact: {
          artifactKind: 'root' as const,
          artifactId: 'canonical-root:0000',
          rootId: 'frontier-render-capability-root',
          sourceSnapshotHash: `sha256:${'a'.repeat(64)}`,
          rootIds: ['frontier-render-capability-root'],
          sha256: `sha256:${'b'.repeat(64)}`,
          width: 960,
          height: 640,
          renderer: {
            rendererId: 'render-core',
            buildId: `sha256:${'c'.repeat(64)}`,
            backend: 'wasm-skia',
            colorProfile: 'srgb',
          },
          byteLength: 2,
          chunkCount: 2,
        },
      },
      chunks: ['AQ==', 'Ag=='],
    };
    return {
      request: vi.fn(async () => undefined),
      subscribe: vi.fn(() => () => undefined),
      getSnapshot: vi.fn(() => snapshot),
      serializeCandidateRenderStatus: vi.fn((status: unknown) =>
        JSON.stringify(status),
      ),
    };
  });

vi.mock(
  '@/features/e2e-fixtures/candidate-render/candidateRenderCoordinator',
  () => ({
    candidateRenderCoordinator: { request, subscribe, getSnapshot },
    serializeCandidateRenderStatus,
  }),
);

import { CandidateRenderE2EBridge } from '@/features/e2e-fixtures/candidate-render/CandidateRenderE2EBridge';

describe('CandidateRenderE2EBridge', () => {
  beforeEach(() => request.mockClear());

  it('exposes only two fixed scenario controls, closed status, and dense accessible chunks', async () => {
    const { container } = render(<CandidateRenderE2EBridge />);

    const bridge = container.querySelector('[data-candidate-render-e2e]');
    expect(bridge?.className).toContain('fixed bottom-2 left-[248px]');
    expect(bridge?.className).not.toContain('left-0');
    expect(bridge?.className).not.toContain('top-0');
    expect(bridge?.className).not.toContain('left-1/2');
    expect(bridge?.className).not.toContain('top-1/2');
    expect(bridge?.className.split(/\s+/)).toContain('z-[2147483647]');

    const controls = screen.getAllByRole('button');
    expect(controls).toHaveLength(2);
    for (const control of controls) {
      expect(control.className).toBe('size-1 shrink-0 border-0 p-0');
    }
    expect(
      controls.map((control) => control.getAttribute('aria-label')),
    ).toEqual([
      'Render candidate capability corpus',
      'Render candidate missing-font readiness',
    ]);
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Render candidate capability corpus',
      }),
    );
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Render candidate missing-font readiness',
      }),
    );
    expect(request).toHaveBeenNthCalledWith(1, 'capability-corpus');
    expect(request).toHaveBeenNthCalledWith(2, 'missing-font-readiness');

    const status = screen.getByRole('status', {
      name: 'Candidate render status',
    });
    expect(status.getAttribute('aria-valuetext')).toBe(status.textContent);
    expect(JSON.parse(status.textContent ?? '')).toMatchObject({
      schemaVersion: 1,
      state: 'succeeded',
      runId: 3,
    });
    expect(
      screen.getByRole('status', { name: 'Candidate render PNG run 3 chunk 0' })
        .textContent,
    ).toBe('AQ==');
    expect(
      screen.getByRole('status', { name: 'Candidate render PNG run 3 chunk 1' })
        .textContent,
    ).toBe('Ag==');
    expect(
      screen.queryByLabelText(/accept|commit|place|workspace|import/i),
    ).toBeNull();
  });
});
