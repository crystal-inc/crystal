import type {
  BoundsDragOptions,
  ClickOptions,
  DragDestination,
  GestureOptions,
  HeldPointerGesture,
  Point,
  PointerInput,
  Rect,
  RelativePoint,
  WheelOptions,
} from '../core/input/input.ts';

export interface PointerTargetActions {
  movePointerTo(at?: RelativePoint): Promise<void>;
  click(options?: ClickOptions): Promise<void>;
  doubleClick(options?: ClickOptions): Promise<void>;
  rightClick(options?: ClickOptions): Promise<void>;
  longPress(options?: ClickOptions): Promise<void>;
  drag(options: Omit<BoundsDragOptions, 'bounds'>): Promise<void>;
  dragBy(delta: Point, options?: GestureOptions): Promise<void>;
  beginDragBy(
    delta: Point,
    options?: GestureOptions,
  ): Promise<HeldPointerGesture>;
  dragThrough(
    points: readonly RelativePoint[],
    options?: GestureOptions,
  ): Promise<void>;
  dragAndCancel(
    destination: DragDestination,
    options?: GestureOptions,
  ): Promise<void>;
  wheel(options: WheelOptions): Promise<void>;
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

function snapshotArgument<T>(value: T): T {
  return deepFreeze(structuredClone(value));
}

export function createPointerTarget(
  resolveBounds: () => Promise<Rect>,
  input: PointerInput,
): PointerTargetActions {
  return Object.freeze({
    async movePointerTo(at?: RelativePoint): Promise<void> {
      const atSnapshot = snapshotArgument(at);
      await input.movePointerTo(await resolveBounds(), atSnapshot);
    },
    async click(options?: ClickOptions): Promise<void> {
      const optionsSnapshot = snapshotArgument(options);
      await input.clickBounds(await resolveBounds(), optionsSnapshot);
    },
    async doubleClick(options?: ClickOptions): Promise<void> {
      const optionsSnapshot = snapshotArgument(options);
      await input.doubleClick(await resolveBounds(), optionsSnapshot);
    },
    async rightClick(options?: ClickOptions): Promise<void> {
      const optionsSnapshot = snapshotArgument(options);
      await input.rightClick(await resolveBounds(), optionsSnapshot);
    },
    async longPress(options?: ClickOptions): Promise<void> {
      const optionsSnapshot = snapshotArgument(options);
      await input.longPress(await resolveBounds(), optionsSnapshot);
    },
    async drag(options: Omit<BoundsDragOptions, 'bounds'>): Promise<void> {
      const optionsSnapshot = snapshotArgument(options);
      const bounds = await resolveBounds();
      await input.dragBounds({ ...optionsSnapshot, bounds });
    },
    async dragBy(delta: Point, options?: GestureOptions): Promise<void> {
      const deltaSnapshot = snapshotArgument(delta);
      const optionsSnapshot = snapshotArgument(options);
      await input.dragBoundsBy(
        await resolveBounds(),
        deltaSnapshot,
        optionsSnapshot,
      );
    },
    async beginDragBy(
      delta: Point,
      options?: GestureOptions,
    ): Promise<HeldPointerGesture> {
      const deltaSnapshot = snapshotArgument(delta);
      const optionsSnapshot = snapshotArgument(options);
      return input.beginDragBoundsBy(
        await resolveBounds(),
        deltaSnapshot,
        optionsSnapshot,
      );
    },
    async dragThrough(
      points: readonly RelativePoint[],
      options?: GestureOptions,
    ): Promise<void> {
      const pointsSnapshot = snapshotArgument(points);
      const optionsSnapshot = snapshotArgument(options);
      await input.dragBoundsThrough(
        await resolveBounds(),
        pointsSnapshot,
        optionsSnapshot,
      );
    },
    async dragAndCancel(
      destination: DragDestination,
      options?: GestureOptions,
    ): Promise<void> {
      const destinationSnapshot = snapshotArgument(destination);
      const optionsSnapshot = snapshotArgument(options);
      await input.dragBoundsAndCancel(
        await resolveBounds(),
        destinationSnapshot,
        optionsSnapshot,
      );
    },
    async wheel(options: WheelOptions): Promise<void> {
      const optionsSnapshot = snapshotArgument(options);
      await input.wheel(await resolveBounds(), optionsSnapshot);
    },
  });
}
