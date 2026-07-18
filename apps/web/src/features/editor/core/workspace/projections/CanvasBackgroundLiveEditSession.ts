import type { OverlayOwner } from '@repo/engine/scene';
import {
  CANVAS_BACKGROUND_GESTURE_SLOT,
  LiveEditSession,
  type CanvasBackgroundState,
  type LiveEditProjection,
  type PresenceProvider,
} from '@repo/renderer';

interface CanvasBackgroundMutation {
  setBackground(background: CanvasBackgroundState): void;
}

const previewOwners = new WeakMap<PresenceProvider, OverlayOwner>();
const COMMIT_IDENTITY = Object.freeze({ kind: 'canvas-preferences' });

class CanvasBackgroundProjection
  implements
    LiveEditProjection<
      CanvasBackgroundState,
      undefined,
      CanvasBackgroundMutation,
      CanvasBackgroundState,
      CanvasBackgroundMutation
    >
{
  private readonly presence: PresenceProvider;

  constructor(presence: PresenceProvider) {
    this.presence = presence;
  }

  capture(): undefined {
    return undefined;
  }

  begin(): void {}

  preview(owner: OverlayOwner, background: CanvasBackgroundState): void {
    previewOwners.set(this.presence, owner);
    this.presence.setLocalKey(CANVAS_BACKGROUND_GESTURE_SLOT, background);
  }

  prepareCommit(
    background: CanvasBackgroundState,
  ): CanvasBackgroundState {
    return background;
  }

  applyCommit(
    background: CanvasBackgroundState,
    preferences: CanvasBackgroundMutation,
  ): void {
    preferences.setBackground(background);
  }

  release(owner: OverlayOwner): void {
    if (previewOwners.get(this.presence) !== owner) return;
    this.presence.setLocalKey(CANVAS_BACKGROUND_GESTURE_SLOT, null);
    previewOwners.delete(this.presence);
  }
}

export class CanvasBackgroundLiveEditSession {
  private readonly session: LiveEditSession<
    CanvasBackgroundState,
    undefined,
    CanvasBackgroundMutation,
    CanvasBackgroundState,
    CanvasBackgroundMutation
  >;

  constructor(options: {
    readonly presence: PresenceProvider;
    readonly preferences: CanvasBackgroundMutation;
    readonly owner?: OverlayOwner;
  }) {
    const projection = new CanvasBackgroundProjection(options.presence);
    this.session = new LiveEditSession({
      owner: options.owner ?? Symbol('canvas-background-live-edit'),
      projection,
      readLatest: () => options.preferences,
      getCommitIdentity: () => COMMIT_IDENTITY,
      runAction: async (_label, action) => action(options.preferences),
    });
  }

  begin(): void {
    this.session.begin();
  }

  preview(background: CanvasBackgroundState): void {
    this.session.preview(background);
  }

  commit(): Promise<void> {
    return this.session.commit('Canvas background');
  }

  cancel(): void {
    this.session.cancel();
  }
}
