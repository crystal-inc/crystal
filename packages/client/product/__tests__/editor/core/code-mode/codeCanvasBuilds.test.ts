import { expect, it, vi } from 'vitest';
import { createCodeCanvasBuilds } from '@/features/editor/core/code-mode/codeCanvasBuilds';
import { createFakeAgentSessionService } from '../../../features/agent/_fakeAgentSessionService';

const input = {
  documentKey: 'document-1',
  pageId: 'page-2',
  frameIds: ['dashboard', 'settings'],
  target: { projectId: 'project-1', directory: '/projects/app' },
};

it('passes the selected canvas items to a dedicated run and reserves its folder through the first turn', async () => {
  const fake = createFakeAgentSessionService();
  const builds = createCodeCanvasBuilds(fake.service.timelines);
  const launch = vi.fn<Parameters<typeof builds.start>[1]>(
    async (_text, _context, onSessionCreated) => {
      onSessionCreated('build-chat');
      return { sessionId: 'build-chat', turnId: 'build-turn' };
    },
  );
  try {
    const started = builds.start(input, launch);
    await vi.waitFor(() => expect(launch).toHaveBeenCalledOnce());
    expect(launch).toHaveBeenCalledWith(
      'Implement the selected canvas items in the connected project with ID project-1. Preserve the existing project structure.',
      {
        mode: 'code',
        pageId: 'page-2',
        selectedIds: ['dashboard', 'settings'],
      },
      expect.any(Function),
    );
    expect(builds.getSnapshot()[0]).toMatchObject({
      sessionId: 'build-chat',
      phase: 'queued',
    });
    fake.emit('build-chat', 'build-turn', { kind: 'turn.started', ordinal: 1 });
    await vi.waitFor(() =>
      expect(builds.getSnapshot()[0]?.phase).toBe('running'),
    );
    expect(
      await builds.start(
        {
          ...input,
          documentKey: 'document-2',
          target: { ...input.target, projectId: 'project-2' },
        },
        launch,
      ),
    ).toBe('busy');
    expect(
      await builds.start(
        {
          ...input,
          frameIds: ['dashboard'],
          target: { projectId: 'another', directory: '/projects/another' },
        },
        launch,
      ),
    ).toBe('busy');
    expect(launch).toHaveBeenCalledOnce();
    fake.emit('build-chat', 'build-turn', { kind: 'turn.completed' });
    expect(await started).toBe('started');
    expect(builds.getSnapshot()[0]?.phase).toBe('completed');
    const retry = vi.fn(async () => null);
    expect(await builds.start(input, retry)).toBe('failed');
    expect(retry).toHaveBeenCalledOnce();
  } finally {
    fake.service.dispose();
  }
});

it('uses the approved new-project prompt and releases the reservation on disposal', async () => {
  const fake = createFakeAgentSessionService();
  const lifetime = new AbortController();
  const builds = createCodeCanvasBuilds(
    fake.service.timelines,
    lifetime.signal,
  );
  const launch = vi.fn(async () => ({
    sessionId: 'build-chat',
    turnId: 'turn',
  }));
  const started = builds.start({ ...input, target: null }, launch);
  try {
    await vi.waitFor(() =>
      expect(builds.getSnapshot()[0]?.phase).toBe('queued'),
    );
    expect(launch).toHaveBeenCalledWith(
      'Create a new project and implement the selected canvas items.',
      expect.objectContaining({ pageId: input.pageId }),
      expect.any(Function),
    );
    expect(await builds.start(input, launch)).toBe('busy');
    lifetime.abort();
    expect(await started).toBe('failed');
    expect(builds.getSnapshot()[0]?.phase).toBe('unknown');
  } finally {
    lifetime.abort();
    fake.service.dispose();
  }
});
