import { normalizeHeldKeys, type WheelOptions } from './gesture.ts';
import {
  createInputProgram,
  inputTick,
  keyDown,
  keyUp,
  pointerDown,
  pointerMove,
  pointerUp,
  waitTick,
  wheelScroll,
  type InputProgram,
  type InputTick,
  type PointerButton,
  type ViewportPoint,
} from './program.ts';
import { WHEEL_SCROLL_DURATION_MS } from './motionProfile.ts';
import {
  assertViewportPoint,
  pointInBounds,
  snapshotBounds,
  type BoundsTarget,
  type Rect,
  type RelativePoint,
} from './geometry.ts';

export interface InputComposer {
  movePointerTo(target: BoundsTarget, at?: RelativePoint): InputComposer;
  movePointerToViewport(point: ViewportPoint): InputComposer;
  pointerDown(button?: PointerButton): InputComposer;
  pointerUp(button?: PointerButton): InputComposer;
  keyDown(key: string): InputComposer;
  keyUp(key: string): InputComposer;
  wheel(options: WheelOptions): InputComposer;
  pause(durationMs: number): InputComposer;
  perform(): Promise<void>;
}

export type InputProgramExecutor = (program: InputProgram) => Promise<void>;

type InputIntent =
  | Readonly<{
      type: 'moveToTarget';
      target: BoundsTarget;
      at?: RelativePoint;
    }>
  | Readonly<{ type: 'moveToViewport'; point: ViewportPoint }>
  | Readonly<{ type: 'pointerDown' | 'pointerUp'; button: PointerButton }>
  | Readonly<{ type: 'keyDown' | 'keyUp'; key: string }>
  | Readonly<{ type: 'wheel'; options: WheelOptions }>
  | Readonly<{ type: 'pause'; durationMs: number }>;

class ComposedInput implements InputComposer {
  readonly #intents: InputIntent[] = [];
  #performed = false;

  constructor(private readonly execute: InputProgramExecutor) {}

  #append(intent: InputIntent): this {
    if (this.#performed) throw new Error('Input composer already performed');
    this.#intents.push(intent);
    return this;
  }

  movePointerTo(target: BoundsTarget, at?: RelativePoint): this {
    return this.#append({
      type: 'moveToTarget',
      target,
      ...(at === undefined ? {} : { at: Object.freeze({ ...at }) }),
    });
  }

  movePointerToViewport(point: ViewportPoint): this {
    assertViewportPoint(point);
    return this.#append({
      type: 'moveToViewport',
      point: Object.freeze({ ...point }),
    });
  }

  pointerDown(button: PointerButton = 'left'): this {
    return this.#append({ type: 'pointerDown', button });
  }

  pointerUp(button: PointerButton = 'left'): this {
    return this.#append({ type: 'pointerUp', button });
  }

  keyDown(key: string): this {
    return this.#append({ type: 'keyDown', key });
  }

  keyUp(key: string): this {
    return this.#append({ type: 'keyUp', key });
  }

  wheel(options: WheelOptions): this {
    if (
      options.durationMs !== undefined &&
      (!Number.isSafeInteger(options.durationMs) || options.durationMs <= 0)
    )
      throw new Error('Wheel duration must be a positive safe integer');
    return this.#append({
      type: 'wheel',
      options: Object.freeze({
        ...(options.deltaX === undefined ? {} : { deltaX: options.deltaX }),
        ...(options.deltaY === undefined ? {} : { deltaY: options.deltaY }),
        ...(options.at === undefined
          ? {}
          : { at: Object.freeze({ ...options.at }) }),
        ...(options.whileHolding === undefined
          ? {}
          : { whileHolding: [...options.whileHolding] }),
        ...(options.durationMs === undefined
          ? {}
          : { durationMs: options.durationMs }),
      }),
    });
  }

  pause(durationMs: number): this {
    if (!Number.isSafeInteger(durationMs) || durationMs <= 0) {
      throw new Error('Input pause duration must be a positive safe integer');
    }
    return this.#append({ type: 'pause', durationMs });
  }

  async perform(): Promise<void> {
    if (this.#performed) throw new Error('Input composer already performed');
    this.#performed = true;

    const resolvedBounds = new Map<BoundsTarget, Rect>();
    const boundsFor = async (target: BoundsTarget): Promise<Rect> => {
      const existing = resolvedBounds.get(target);
      if (existing !== undefined) return existing;
      const bounds = snapshotBounds(await target.bounds());
      resolvedBounds.set(target, bounds);
      return bounds;
    };

    const ticks: InputTick[] = [];
    let currentPoint: ViewportPoint | undefined;
    let currentTarget: BoundsTarget | undefined;
    for (const intent of this.#intents) {
      switch (intent.type) {
        case 'moveToTarget': {
          currentPoint = pointInBounds(
            await boundsFor(intent.target),
            intent.at,
          );
          currentTarget = intent.target;
          ticks.push(inputTick([pointerMove(currentPoint)]));
          break;
        }
        case 'moveToViewport':
          currentPoint = intent.point;
          currentTarget = undefined;
          ticks.push(inputTick([pointerMove(intent.point)]));
          break;
        case 'pointerDown':
          ticks.push(inputTick([pointerDown(intent.button)]));
          break;
        case 'pointerUp':
          ticks.push(inputTick([pointerUp(intent.button)]));
          break;
        case 'keyDown':
          ticks.push(inputTick([keyDown(intent.key)]));
          break;
        case 'keyUp':
          ticks.push(inputTick([keyUp(intent.key)]));
          break;
        case 'pause':
          ticks.push(waitTick(intent.durationMs));
          break;
        case 'wheel': {
          if (intent.options.at !== undefined) {
            if (currentTarget === undefined) {
              throw new Error(
                'Relative wheel origin requires a current bounds target',
              );
            }
            currentPoint = pointInBounds(
              await boundsFor(currentTarget),
              intent.options.at,
            );
          }
          if (currentPoint === undefined) {
            throw new Error('Wheel input requires a current pointer point');
          }
          const modifiers = normalizeHeldKeys(intent.options);
          for (const modifier of modifiers) {
            ticks.push(inputTick([keyDown(modifier)]));
          }
          ticks.push(
            inputTick(
              [
                wheelScroll(
                  currentPoint,
                  intent.options.deltaX ?? 0,
                  intent.options.deltaY ?? 0,
                ),
              ],
              intent.options.durationMs ?? WHEEL_SCROLL_DURATION_MS,
            ),
          );
          for (const modifier of modifiers.toReversed()) {
            ticks.push(inputTick([keyUp(modifier)]));
          }
          break;
        }
      }
    }

    await this.execute(createInputProgram('composed-input', ticks));
  }
}

export function createInputComposer(
  execute: InputProgramExecutor,
): InputComposer {
  return new ComposedInput(execute);
}
