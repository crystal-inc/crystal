import type { LocalSceneView } from '@repo/engine/scene';
import type { CanvasPlayPort } from './canvasPlayPort';
import type { PrototypeFlow } from './prototypeFlow';
import {
  prototypeHotspotIds,
  sameHotspots,
  type PrototypeHotspot,
} from './prototypeHotspots';
import {
  advancePrototype,
  backPrototype,
  canGoBackPrototype,
  clickPrototype,
  nextPrototypeWakeAt,
  prototypeClickOutcome,
  restartPrototype,
  startPrototype,
  type PrototypePlayerState,
} from './prototypePlayer';
import {
  composePrototypeStage,
  type PrototypeScreenSize,
} from './prototypeStage';
import {
  PROTOTYPE_PLAYER_OWNER,
  PrototypeStagePresenter,
} from './prototypeStagePresenter';
import type { PrototypeScene } from './prototypeTypes';

/** Time and scheduling, injected so a test can drive the session by hand. */
export interface PrototypeClock {
  now(): number;
  /** Run `callback` on the next animation frame; returns a cancel. */
  requestFrame(callback: () => void): () => void;
  /** Run `callback` after `ms`; returns a cancel. */
  setTimer(callback: () => void, ms: number): () => void;
}

/** The camera, so playing can frame the stage and leave the view as it was. */
export interface PrototypeCamera {
  /** Frame the flow start; returns how to put the camera back. */
  fit(frameId: string): () => void;
}

/** What the player shows about itself: the HUD's screen, step and Back. */
export interface PrototypePlayView {
  readonly screenId: string;
  readonly screenName: string;
  /** Screens deep from the flow start: 1 on the start, +1 per navigate. */
  readonly step: number;
  readonly canGoBack: boolean;
  /**
   * Where a click does something, as drawn; empty while a transition moves
   * the layers (an outline would trail them).
   */
  readonly hotspots: readonly PrototypeHotspot[];
}

export interface PrototypePlayDeps {
  /** The page being played; read only. */
  readonly scene: PrototypeScene & {
    subscribeAll(listener: () => void): () => void;
  };
  readonly localScene: LocalSceneView;
  readonly play: CanvasPlayPort;
  readonly camera: PrototypeCamera;
  readonly clock: PrototypeClock;
  /** The session ended on its own (its flow start left the page). */
  readonly onEnded: () => void;
  /** The view changed (another screen, step, Back or hotspots). */
  readonly onView?: (view: PrototypePlayView) => void;
  /** A click that nothing answered: the place to show what is clickable. */
  readonly onDeadClick?: () => void;
  /** Where the given nodes are drawn; without it no hotspot is reported. */
  readonly measureHotspots?: (
    nodeIds: readonly string[],
  ) => readonly PrototypeHotspot[];
  /** The size a screen is laid out at; without it the stored box is used. */
  readonly measureScreen?: (frameId: string) => PrototypeScreenSize | null;
}

const NO_HOTSPOTS: readonly PrototypeHotspot[] = [];

/**
 * One play of a flow on the main canvas: the player state, driven by clicks
 * routed from the canvas and by the clock, drawn every time it changes through
 * the stage presenter. It schedules itself only while something is pending —
 * one animation frame per transition frame or layout that settled under it,
 * one timer for the next after-delay — so an idle prototype costs nothing.
 * Nothing it does writes the document; `exit` leaves the canvas and the camera
 * as they were.
 */
export class PrototypePlaySession {
  private state: PrototypePlayerState;
  private readonly presenter: PrototypeStagePresenter;
  private cancelScheduled: (() => void) | null = null;
  /** The scheduled render is the next animation frame's, not a timer's. */
  private frameScheduled = false;
  /** Gives back the pointer and the subscriptions, in the order taken. */
  private readonly releases: (() => void)[] = [];
  private restoreCamera: () => void = () => {};
  private ended = false;
  private view: PrototypePlayView | null = null;

  private readonly deps: PrototypePlayDeps;
  readonly flow: PrototypeFlow;

  private constructor(
    deps: PrototypePlayDeps,
    flow: PrototypeFlow,
    state: PrototypePlayerState,
  ) {
    this.deps = deps;
    this.flow = flow;
    this.state = state;
    this.presenter = new PrototypeStagePresenter(deps.localScene, deps.scene);
    try {
      this.begin();
    } catch (error) {
      // Nobody holds a session that failed to start, so nobody could end it.
      this.exit();
      throw error;
    }
  }

  private begin(): void {
    const { camera, play, scene, localScene } = this.deps;
    this.restoreCamera = camera.fit(this.flow.frameId);
    this.releases.push(
      play.start({
        onClick: (nodeId) => this.click(nodeId),
        isInteractive: (nodeId) =>
          prototypeClickOutcome(this.state, scene, nodeId)?.kind ===
          'interaction',
      }),
    );
    this.releases.push(scene.subscribeAll(() => this.render()));
    // Layout settles in the canvas's own frame, after the document changed.
    this.releases.push(
      localScene.subscribe(({ owner }) => {
        if (owner !== PROTOTYPE_PLAYER_OWNER) this.renderNextFrame();
      }),
    );
    this.render();
  }

  /** Start playing `flow`, or null when its start is not a screen. */
  static start(
    deps: PrototypePlayDeps,
    flow: PrototypeFlow,
  ): PrototypePlaySession | null {
    const state = startPrototype(deps.scene, flow.frameId, deps.clock.now());
    return state ? new PrototypePlaySession(deps, flow, state) : null;
  }

  get screenId(): string {
    return this.state.screen.frameId;
  }

  /** The current view; also published through `onView` whenever it changes. */
  get currentView(): PrototypePlayView | null {
    return this.view;
  }

  click(nodeId: string | null): void {
    if (this.ended) return;
    const now = this.deps.clock.now();
    const settled = advancePrototype(this.state, this.deps.scene, now);
    if (!prototypeClickOutcome(settled, this.deps.scene, nodeId))
      this.deps.onDeadClick?.();
    this.state = clickPrototype(settled, this.deps.scene, nodeId, now);
    this.render();
  }

  /** The player's Back: close the top overlay, else return a screen. */
  back(): void {
    if (this.ended) return;
    this.state = backPrototype(
      this.state,
      this.deps.scene,
      this.deps.clock.now(),
    );
    this.render();
  }

  restart(): void {
    if (this.ended) return;
    const restarted = restartPrototype(
      this.state,
      this.deps.scene,
      this.deps.clock.now(),
    );
    if (!restarted) return this.endItself();
    this.state = restarted;
    this.render();
  }

  /**
   * Stop playing and release the canvas. `restoreCamera: false` leaves the
   * camera where it is — for an exit forced by the page, graph or canvas
   * changing underneath, where the camera already belongs to something else.
   */
  exit({ restoreCamera = true }: { restoreCamera?: boolean } = {}): void {
    if (this.ended) return;
    this.ended = true;
    this.cancelScheduled?.();
    this.cancelScheduled = null;
    for (const release of this.releases.splice(0)) release();
    this.presenter.dispose();
    if (restoreCamera) this.restoreCamera();
  }

  private render(): void {
    if (this.ended) return;
    this.cancelScheduled?.();
    this.cancelScheduled = null;
    this.frameScheduled = false;
    const now = this.deps.clock.now();
    this.state = advancePrototype(this.state, this.deps.scene, now);
    const frame = composePrototypeStage(
      this.state,
      this.deps.scene,
      now,
      this.deps.measureScreen,
    );
    if (!frame) return this.endItself();
    this.presenter.present(frame);
    this.publishView();
    if (this.state.transition) return this.renderNextFrame();
    const wake = nextPrototypeWakeAt(this.state);
    if (wake !== null)
      this.cancelScheduled = this.deps.clock.setTimer(
        () => this.render(),
        Math.max(0, wake - now),
      );
  }

  /** Render in the next animation frame; it takes over a pending timer. */
  private renderNextFrame(): void {
    if (this.ended || this.frameScheduled) return;
    this.cancelScheduled?.();
    this.frameScheduled = true;
    this.cancelScheduled = this.deps.clock.requestFrame(() => this.render());
  }

  private publishView(): void {
    const { scene, measureHotspots } = this.deps;
    const screenId = this.state.screen.frameId;
    const hotspots =
      this.state.transition || !measureHotspots
        ? NO_HOTSPOTS
        : measureHotspots(prototypeHotspotIds(this.state, scene));
    const next: PrototypePlayView = {
      screenId,
      screenName: scene.getNode(screenId)?.name ?? '',
      step: this.state.history.length + 1,
      canGoBack: canGoBackPrototype(this.state),
      hotspots,
    };
    const previous = this.view;
    if (
      previous &&
      previous.screenId === next.screenId &&
      previous.screenName === next.screenName &&
      previous.step === next.step &&
      previous.canGoBack === next.canGoBack &&
      sameHotspots(previous.hotspots, next.hotspots)
    )
      return;
    this.view = next;
    this.deps.onView?.(next);
  }

  private endItself(): void {
    this.exit();
    this.deps.onEnded();
  }
}
