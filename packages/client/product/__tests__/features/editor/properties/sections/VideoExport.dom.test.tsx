import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import { act, screen, waitFor, cleanup } from '@testing-library/react';
import { createNode } from '@repo/engine/nodes';
import { renderWithDoc } from '../../../../_test-utils';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { ExportSection } from '@/features/editor/ui/properties/sections/ExportSection';
import type { VideoExportInput } from '@/features/editor/core/operations/export/video/runVideoExport';
import type { Fill, ProgramDefinition } from '@repo/paint';

const mocks = vi.hoisted(() => ({
  run: vi.fn(),
  canEncode: vi.fn(),
  save: vi.fn(),
}));

vi.mock(
  '@/features/editor/core/operations/export/video/runVideoExport',
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    runVideoExport: mocks.run,
    videoExportDeps: () => ({}),
  }),
);
vi.mock(
  '@/features/editor/core/operations/export/video/encodeMp4',
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    canEncodeMp4: mocks.canEncode,
  }),
);
vi.mock('@/platform/saveFile', () => ({ saveFile: mocks.save }));

const TIMED: ProgramDefinition = {
  id: 'timed',
  name: 'Timed',
  role: 'fill',
  source: 'half4 main(float2 p) { return half4(fract(time)); }',
  inputs: [],
};
const timedFill: Fill = {
  paint: { type: 'program', programId: 'timed', inputs: {} },
  opacity: 1,
  visible: true,
};

/** `rect` and `rect2` animate (a program reading `time`); `still` does not. */
async function renderRect(
  width = 100,
  height = 40,
  ids = ['rect'],
  expectVideo = true,
) {
  const utils = await renderWithDoc(
    <PropertyPanelSelectionHarness ids={ids} component={ExportSection} />,
    {
      setup: (doc) => {
        doc.programs.upsert(TIMED);
        const page = doc.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        for (const [id, fills] of [
          ['rect', [timedFill]],
          ['rect2', [timedFill]],
          ['still', []],
        ] as const)
          page.sceneGraph.addNode({
            ...createNode('rect', {
              transform: { x: 0, y: 0, width, height, rotation: 0 },
              fills: { fills: [...fills] },
            }),
            id,
          });
      },
    },
  );
  const toggle = screen
    .getAllByRole('button', { name: 'Export' })
    .find((button) => button.hasAttribute('aria-expanded'))!;
  await utils.user.click(toggle);
  if (expectVideo) await screen.findByRole('button', { name: 'Export video' });
  return utils;
}

beforeEach(() => {
  mocks.run.mockReset();
  mocks.save.mockReset().mockResolvedValue('saved');
  mocks.canEncode.mockReset().mockResolvedValue(true);
});
afterEach(() => cleanup());

describe('video export control', () => {
  it('exports with progress, then saves the mp4', async () => {
    let finish!: (v: unknown) => void;
    mocks.run.mockImplementation(
      (input: VideoExportInput) =>
        new Promise((resolve) => {
          input.onProgress?.(12, 150);
          finish = resolve;
        }),
    );
    const { user } = await renderRect();
    expect((screen.getByLabelText('Duration') as HTMLInputElement).value).toBe(
      '5.0',
    );
    expect(
      screen.getByRole('combobox', { name: 'Frame rate' }).textContent,
    ).toContain('30');
    expect(
      (screen.getByLabelText('Video scale') as HTMLInputElement).value,
    ).toBe('1.00');
    expect(
      screen.getByRole('combobox', { name: 'Export format' }).textContent,
    ).toContain('PNG');
    expect(screen.getByLabelText('Scale')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: /^Export (?!video)/ }),
    ).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Export video' }));

    expect(await screen.findByText('Exporting 12 / 150')).toBeTruthy();
    expect(mocks.run.mock.calls[0]![0]).toMatchObject({
      nodeId: 'rect',
      durationS: 5,
      fps: 30,
      scale: 1,
    });
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
    expect(
      screen
        .getByRole('combobox', { name: 'Frame rate' })
        .getAttribute('aria-disabled'),
    ).toBe('true');

    const bytes = new Uint8Array([1, 2, 3]);
    finish({ ok: true, data: { filename: 'Rectangle.mp4', bytes } });
    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith(
        bytes,
        'Rectangle.mp4',
        'video/mp4',
      ),
    );
    expect(
      await screen.findByRole('button', { name: 'Export video' }),
    ).toBeTruthy();
  });

  it('cancel aborts and saves nothing', async () => {
    mocks.run.mockImplementation(
      (input: VideoExportInput) =>
        new Promise((resolve) => {
          input.onProgress?.(3, 150);
          input.signal!.addEventListener('abort', () =>
            resolve({
              ok: false,
              error: { code: 'export-cancelled', message: 'cancelled' },
            }),
          );
        }),
    );
    const { user } = await renderRect();
    await user.click(screen.getByRole('button', { name: 'Export video' }));
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));

    expect(
      await screen.findByRole('button', { name: 'Export video' }),
    ).toBeTruthy();
    expect(mocks.save).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows a failed export inline', async () => {
    mocks.run.mockResolvedValue({
      ok: false,
      error: { code: 'video-frame-failed', message: 'Video frame 2 broke' },
    });
    const { user } = await renderRect();
    await user.click(screen.getByRole('button', { name: 'Export video' }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Video frame 2 broke',
    );
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('is disabled with the reason when the host cannot encode', async () => {
    mocks.canEncode.mockResolvedValue(false);
    await renderRect();
    expect(
      await screen.findByText("Video export isn't supported here."),
    ).toBeTruthy();
    expect(
      (
        screen.getByRole('button', {
          name: 'Export video',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it('is disabled with the size cap copy when the size is over 4K', async () => {
    await renderRect(5000, 3000);
    expect(
      await screen.findByText(
        'Video is limited to 4K (3840×2160). Lower the scale.',
      ),
    ).toBeTruthy();
    expect(
      (
        screen.getByRole('button', {
          name: 'Export video',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it('aborts a running export when the panel goes away, and saves nothing', async () => {
    let signal!: AbortSignal;
    mocks.run.mockImplementation(
      (input: VideoExportInput) =>
        new Promise((resolve) => {
          signal = input.signal!;
          input.signal!.addEventListener('abort', () =>
            resolve({
              ok: true,
              data: { filename: 'x.mp4', bytes: new Uint8Array([1]) },
            }),
          );
        }),
    );
    const { user, unmount } = await renderRect();
    await user.click(screen.getByRole('button', { name: 'Export video' }));
    await waitFor(() => expect(mocks.run).toHaveBeenCalled());
    unmount();
    expect(signal.aborted).toBe(true);
    await Promise.resolve();
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('aborts the old run when the exported node changes', async () => {
    let signal!: AbortSignal;
    mocks.run.mockImplementation(
      (input: VideoExportInput) =>
        new Promise(() => {
          signal = input.signal!;
          input.onProgress?.(3, 150);
        }),
    );
    const { user, rerender } = await renderRect();
    await user.click(screen.getByRole('button', { name: 'Export video' }));
    await screen.findByText('Exporting 3 / 150');
    rerender(
      <PropertyPanelSelectionHarness
        ids={['rect2']}
        component={ExportSection}
      />,
    );
    await waitFor(() => expect(signal.aborted).toBe(true));
    expect(screen.queryByText(/Exporting/)).toBeNull();
  });

  it('shows a thrown export or save error inline', async () => {
    mocks.run.mockRejectedValue(new Error('encoder exploded'));
    const { user } = await renderRect();
    await user.click(screen.getByRole('button', { name: 'Export video' }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      'encoder exploded',
    );
    expect(
      await screen.findByRole('button', { name: 'Export video' }),
    ).toBeTruthy();
  });

  it('rejects invalid duration input and snaps a valid edit to half-second steps', async () => {
    const { user } = await renderRect();
    const input = screen.getByLabelText('Duration') as HTMLInputElement;
    await user.click(input);
    await waitFor(() => expect(document.activeElement).toBe(input));
    await user.clear(input);
    await user.type(input, 'abc');
    await user.tab();
    expect(input.value).toBe('5.0');
    await user.click(input);
    await waitFor(() => expect(document.activeElement).toBe(input));
    await user.clear(input);
    await user.type(input, '2.3');
    await user.tab();
    expect(input.value).toBe('2.5');
  });

  it('offers no video control for a multi-selection', async () => {
    await renderRect(100, 40, ['rect', 'rect2'], false);
    expect(screen.queryByRole('button', { name: 'Export video' })).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Export selection' }),
    ).toBeTruthy();
  });
  it('offers no video control for a node that does not move', async () => {
    await renderRect(100, 40, ['still'], false);
    expect(
      screen.getByRole('button', { name: 'Export Rectangle' }),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Export video' })).toBeNull();
    expect(screen.queryByLabelText('Duration')).toBeNull();
  });

  it('drops the video control, and its settings, when the selection turns static', async () => {
    const { user, rerender } = await renderRect();
    const duration = screen.getByLabelText('Duration') as HTMLInputElement;
    await user.click(duration);
    await user.clear(duration);
    await user.type(duration, '2');
    await user.tab();
    expect(duration.value).toBe('2.0');
    rerender(
      <PropertyPanelSelectionHarness
        ids={['still']}
        component={ExportSection}
      />,
    );
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Export video' })).toBeNull(),
    );
    expect(
      screen.getByRole('combobox', { name: 'Export format' }).textContent,
    ).toContain('PNG');
    rerender(
      <PropertyPanelSelectionHarness
        ids={['rect']}
        component={ExportSection}
      />,
    );
    expect(
      ((await screen.findByLabelText('Duration')) as HTMLInputElement).value,
    ).toBe('5.0');
  });

  it('drops the video control, aborting a run, when its program stops moving', async () => {
    let signal!: AbortSignal;
    mocks.run.mockImplementation(
      (input: VideoExportInput) =>
        new Promise(() => {
          signal = input.signal!;
          input.onProgress?.(3, 150);
        }),
    );
    const { user, doc } = await renderRect();
    await user.click(screen.getByRole('button', { name: 'Export video' }));
    await screen.findByText('Exporting 3 / 150');
    // The definition stops reading `time`: the node no longer moves.
    act(() => {
      doc.programs.upsert({
        ...TIMED,
        source: 'half4 main(float2 p) { return half4(1); }',
      });
    });
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull(),
    );
    expect(signal.aborted).toBe(true);
    expect(screen.queryByRole('button', { name: 'Export video' })).toBeNull();
  });

  it('drops the video control when the moving layer is hidden', async () => {
    const { doc } = await renderRect();
    const graph = doc.getPages()[0]!.sceneGraph;
    act(() => {
      graph.updateComponent('rect', 'appearance', { visible: false });
    });
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Export video' })).toBeNull(),
    );
  });
});
