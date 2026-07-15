import { generateId } from '@repo/shared';
import type { OverlayOwner } from '@repo/engine/scene';
import {
  GESTURE_KEYED_PREFIX,
  LiveEditSession,
  writeDocStateOverrides,
  type CanvasStateProvider,
  type LiveEditProjection,
  type PresenceProvider,
} from '@repo/renderer';

export interface DocumentStateLiveEditIntent {
  readonly kind: 'docState';
  readonly key: string;
  readonly value: unknown;
}

type DocumentStatePlan = ReadonlyMap<string, unknown>;

const keyedOwners = new WeakMap<PresenceProvider, Map<string, string>>();

class DocumentStateProjection
  implements
    LiveEditProjection<
      DocumentStateLiveEditIntent,
      undefined,
      CanvasStateProvider,
      DocumentStatePlan,
      CanvasStateProvider
    >
{
  private readonly values = new Map<string, unknown>();
  private readonly gestureId = generateId();
  private readonly presence: PresenceProvider;

  constructor(presence: PresenceProvider) {
    this.presence = presence;
  }

  capture(): undefined {
    return undefined;
  }

  begin(): void {
    this.values.clear();
  }

  preview(_owner: OverlayOwner, intent: DocumentStateLiveEditIntent): void {
    const key = `${GESTURE_KEYED_PREFIX}${intent.key}`;
    this.values.set(key, intent.value);
    const owners = keyedOwners.get(this.presence) ?? new Map<string, string>();
    owners.set(key, this.gestureId);
    keyedOwners.set(this.presence, owners);
    this.presence.setLocalKey(key, intent.value);
  }

  prepareCommit(): DocumentStatePlan {
    return new Map(this.values);
  }

  applyCommit(plan: DocumentStatePlan, state: CanvasStateProvider): void {
    writeDocStateOverrides(state, plan);
  }

  release(): void {
    const owners = keyedOwners.get(this.presence);
    for (const key of this.values.keys()) {
      if (owners?.get(key) !== this.gestureId) continue;
      this.presence.setLocalKey(key, null);
      owners.delete(key);
    }
    if (owners?.size === 0) keyedOwners.delete(this.presence);
    this.values.clear();
  }
}

export class DocumentStateLiveEditSession {
  private readonly session: LiveEditSession<
    DocumentStateLiveEditIntent,
    undefined,
    CanvasStateProvider,
    DocumentStatePlan,
    CanvasStateProvider
  >;

  constructor(options: {
    readonly presence: PresenceProvider;
    readonly state: CanvasStateProvider;
    readonly owner?: OverlayOwner;
  }) {
    const projection = new DocumentStateProjection(options.presence);
    this.session = new LiveEditSession({
      owner: options.owner ?? Symbol('document-state-live-edit'),
      projection,
      readLatest: () => options.state,
      getCommitIdentity: () => options.state.getGraph(),
      runAction: (label, action) => options.state.commit(label, () => action(options.state)),
    });
  }

  begin(): void {
    this.session.begin();
  }

  preview(intent: DocumentStateLiveEditIntent): void {
    this.session.preview(intent);
  }

  commit(label: string): Promise<void> {
    return this.session.commit(label);
  }

  cancel(): void {
    this.session.cancel();
  }
}
