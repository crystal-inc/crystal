import { describe, expect, it, vi } from 'vitest';
import { connectWorkspacePreviewLifecycle } from '@/features/workspace-preview/lifecycle/connectWorkspacePreviewLifecycle';

describe('connectWorkspacePreviewLifecycle', () => {
  it('forwards revision checkpoints, treats hidden visibility as stale-only, and cleans up once', () => {
    let revision: ((snapshot: { workspaceId: string; update: Uint8Array; stateVector: Uint8Array; revision: string }) => void) | undefined;
    const workspace = { subscribeRevision: vi.fn((listener) => { revision = listener; return vi.fn(); }), captureSnapshot: vi.fn(() => ({ workspaceId: 'w', update: new Uint8Array(), stateVector: new Uint8Array(), revision: 'r' })), getPages: vi.fn(() => [{ id: 'p' }]) };
    const scheduler = { documentChanged: vi.fn(), setCaptureAllowed: vi.fn(), flushBestEffort: vi.fn(() => Promise.resolve()), dispose: vi.fn() };
    const document = new EventTarget() as Document;
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    const window = new EventTarget() as Window;

    const cleanup = connectWorkspacePreviewLifecycle({ workspace: workspace as never, scheduler: scheduler as never, document, window });
    revision?.({ workspaceId: 'w', update: new Uint8Array(), stateVector: new Uint8Array(), revision: 'changed' });
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('pagehide'));
    cleanup(); cleanup();

    expect(scheduler.documentChanged).toHaveBeenCalledWith(expect.objectContaining({ firstPageId: 'p' }));
    expect(scheduler.setCaptureAllowed).toHaveBeenCalledWith(false);
    expect(scheduler.flushBestEffort).toHaveBeenCalled();
    expect(scheduler.dispose).toHaveBeenCalledOnce();
  });
});
