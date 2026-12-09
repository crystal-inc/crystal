import { expect, it, vi } from 'vitest';
import { createDetachedRenderNativeSession } from '../../src/host/detached-render-worker/detachedRenderNativeSession';
import {
  DETACHED_RENDERER_COMMANDS as commands,
  packApplyDeltas,
} from '../../src/host/detached-renderer/detachedRendererWire';

it('reclaims a session that the native renderer creates after cancellation', async () => {
  let finish!: (value: unknown) => void;
  const created = new Promise<unknown>((resolve) => {
    finish = resolve;
  });
  const invoke = vi.fn(async (command: string) =>
    command === commands.createSession ? created : { destroyed: true },
  );
  const session = createDetachedRenderNativeSession(invoke);
  const pending = session.invoke(commands.createSession, {});
  await session.dispose();
  finish({ sessionId: '51' });
  await expect(pending).rejects.toThrow('cancelled');
  expect(invoke).toHaveBeenLastCalledWith(commands.destroySession, {
    sessionId: '51',
  });
});

it('confines the worker to its own detached renderer for object and binary requests', async () => {
  const invoke = vi.fn(async (command: string) =>
    command === commands.createSession ? { sessionId: '52' } : {},
  );
  const session = createDetachedRenderNativeSession(invoke);
  await session.invoke(commands.createSession, {});
  await expect(session.invoke('begin_export_selection', {})).rejects.toThrow(
    'Unavailable',
  );
  await expect(
    session.invoke(commands.destroySession, { sessionId: '53' }),
  ).rejects.toThrow('does not own');
  await expect(
    session.invoke(
      commands.applyDeltas,
      packApplyDeltas('53', new Uint8Array(4)),
    ),
  ).rejects.toThrow('does not own');
  expect(invoke).toHaveBeenCalledTimes(1);
  await session.invoke(
    commands.applyDeltas,
    packApplyDeltas('52', new Uint8Array(4)),
  );
  await session.dispose();
  await session.dispose();
  expect(invoke).toHaveBeenCalledTimes(3);
});
