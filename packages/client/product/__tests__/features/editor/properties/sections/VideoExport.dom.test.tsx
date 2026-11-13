import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import { screen, waitFor, cleanup } from '@testing-library/react';
import { createNode } from '@repo/engine/nodes';
import { renderWithDoc } from '../../../../_test-utils';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { ExportSection } from '@/features/editor/ui/properties/sections/ExportSection';
import type { VideoExportInput } from '@/features/editor/core/operations/export/video/runVideoExport';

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

async function renderRect(width = 100, height = 40) {
  const utils = await renderWithDoc(
    <PropertyPanelSelectionHarness ids={['rect']} component={ExportSection} />,
    {
      setup: (doc) => {
        const page = doc.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        page.sceneGraph.addNode({
          ...createNode('rect', {
            transform: { x: 0, y: 0, width, height, rotation: 0 },
          }),
          id: 'rect',
        });
      },
    },
  );
  const toggle = screen
    .getAllByRole('button', { name: 'Export' })
    .find((button) => button.hasAttribute('aria-expanded'))!;
  await utils.user.click(toggle);
  return utils;
}

beforeEach(() => {
  mocks.run.mockReset();
  mocks.save.mockReset().mockResolvedValue('saved');
  mocks.canEncode.mockReset().mockResolvedValue(true);
});
afterEach(() => cleanup());

describe('video export control', () => {
  it('shows the defaults and leaves the image rows alone', async () => {
    await renderRect();
    expect((screen.getByLabelText('Duration') as HTMLInputElement).value).toBe(
      '5',
    );
    expect(
      screen.getByRole('combobox', { name: 'Frame rate' }).textContent,
    ).toContain('30');
    expect(
      (screen.getByLabelText('Video scale') as HTMLInputElement).value,
    ).toBe('1');
    expect(
      screen.getByRole('combobox', { name: 'Export format' }).textContent,
    ).toContain('PNG');
    expect(screen.getByLabelText('Scale')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: /^Export (?!video)/ }),
    ).toBeTruthy();
  });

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
    await user.click(screen.getByRole('button', { name: 'Export video' }));

    expect(await screen.findByText('Exporting 12 / 150')).toBeTruthy();
    expect(mocks.run.mock.calls[0]![0]).toMatchObject({
      nodeId: 'rect',
      durationS: 5,
      fps: 30,
      scale: 1,
    });
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();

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
        'Video is limited to 4K (3840×2160) — lower the scale.',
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
});
