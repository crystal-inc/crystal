import { expect, it, vi } from 'vitest';
import { inertTextMeasurement } from './_inertTextMeasurement';
import {
  createTauriRenderCoreHost,
  type TauriInvoke,
} from '../../src/host/tauriRenderCoreHost';
const flush = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, 0));
function fixture() {
  let version = 1;
  const invoke = vi.fn<TauriInvoke>(async (command) => {
    if (command === 'text_layout_snapshot')
      return new Uint8Array([version]).buffer;
    if (command === 'register_font' || command === 'frame_commit') {
      version = 2;
      return 0;
    }
    return undefined;
  });
  return {
    host: createTauriRenderCoreHost({
      invoke,
      textMeasurement: inertTextMeasurement(),
    }),
    invoke,
  };
}
it('font registration cannot retain an old serialized paragraph', async () => {
  const { host } = fixture();
  host.layoutSnapshot(1);
  await flush();
  expect(host.layoutSnapshot(1)).toEqual(new Uint8Array([1]));
  host.registerFont(0, 2, new Uint8Array([1]), { weight: 400, italic: false });
  await flush();
  host.layoutSnapshot(1);
  await flush();
  expect(host.layoutSnapshot(1)).toEqual(new Uint8Array([2]));
});
it('box modifier cannot retain old line wrapping after commit', async () => {
  const { host } = fixture();
  host.layoutSnapshot(1);
  await flush();
  host.setModifierBox(1, 0, 0, 20, 100, 0, 0, false);
  host.render(0, 16);
  await flush();
  host.layoutSnapshot(1);
  await flush();
  expect(host.layoutSnapshot(1)).toEqual(new Uint8Array([2]));
});
it('a read between buffering and committing a delta cannot poison the new epoch', async () => {
  const { host, invoke } = fixture();
  const applied = host.applyDeltas(new ArrayBuffer(0));
  host.layoutSnapshot(1); // same-frame consumer, before the engine's render boundary
  host.render(0, 16);
  await applied;
  await flush();
  host.layoutSnapshot(1);
  await flush();
  expect(invoke.mock.calls.map((call) => call[0])).toEqual([
    'frame_commit',
    'text_layout_snapshot',
  ]);
  expect(host.layoutSnapshot(1)).toEqual(new Uint8Array([2]));
});
it('camera-only changes can reuse a positive paragraph snapshot', async () => {
  const { host, invoke } = fixture();
  host.layoutSnapshot(1);
  await flush();
  host.setViewport(0, 0, 0.1, 100, 100, 2);
  host.render(0, 16);
  await flush();
  expect(host.layoutSnapshot(1)).toEqual(new Uint8Array([1]));
  expect(
    invoke.mock.calls.filter((call) => call[0] === 'text_layout_snapshot'),
  ).toHaveLength(1);
});

it('cleaning a resize modifier invalidates the text snapshot before commit', async () => {
  const { host, invoke } = fixture();
  host.layoutSnapshot(1);
  await flush();
  host.cleanModifiers();
  expect(host.layoutSnapshot(1)).toBeNull();
  expect(invoke.mock.calls.map((call) => call[0])).toEqual([
    'text_layout_snapshot',
  ]);
  host.render(0, 16);
  host.layoutSnapshot(1);
  await flush();
  expect(invoke.mock.calls.map((call) => call[0])).toEqual([
    'text_layout_snapshot',
    'frame_commit',
    'text_layout_snapshot',
  ]);
  expect(host.layoutSnapshot(1)).toEqual(new Uint8Array([2]));
});

it('an unavailable snapshot is retried after a camera change', async () => {
  const invoke = vi.fn<TauriInvoke>(async (command) =>
    command === 'text_layout_snapshot' ? new ArrayBuffer(0) : 0,
  );
  const host = createTauriRenderCoreHost({
    invoke,
    textMeasurement: inertTextMeasurement(),
  });
  host.layoutSnapshot(99);
  await flush();
  host.setViewport(0, 0, 0.1, 100, 100, 2);
  host.render(0, 16);
  await flush();
  expect(host.layoutSnapshot(99)).toBeNull();
  await flush();
  expect(
    invoke.mock.calls.filter((call) => call[0] === 'text_layout_snapshot'),
  ).toHaveLength(2);
});

it('a delayed pre-edit response cannot populate the post-edit cache', async () => {
  let answerOld!: (value: unknown) => void;
  const invoke = vi
    .fn<TauriInvoke>()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answerOld = resolve;
        }),
    )
    .mockResolvedValueOnce(0)
    .mockResolvedValue(new Uint8Array([2]).buffer);
  const host = createTauriRenderCoreHost({
    invoke,
    textMeasurement: inertTextMeasurement(),
  });
  host.layoutSnapshot(1);
  host.setModifierBox(1, 0, 0, 20, 100, 0, 0, false);
  host.render(0, 16);
  answerOld(new Uint8Array([1]).buffer);
  await flush();
  expect(host.layoutSnapshot(1)).toBeNull();
  await flush();
  expect(host.layoutSnapshot(1)).toEqual(new Uint8Array([2]));
});
