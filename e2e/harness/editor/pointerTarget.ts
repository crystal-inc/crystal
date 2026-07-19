import type {
  BoundsDragOptions,
  ClickOptions,
  DragDestination,
  GestureOptions,
  Point,
  PointerInput,
  Rect,
  RelativePoint,
  WheelOptions,
} from "../core/input.js";

export interface PointerTargetActions {
  movePointerTo(at?: RelativePoint): Promise<void>;
  click(options?: ClickOptions): Promise<void>;
  doubleClick(options?: ClickOptions): Promise<void>;
  rightClick(options?: ClickOptions): Promise<void>;
  longPress(options?: ClickOptions): Promise<void>;
  drag(options: Omit<BoundsDragOptions, "bounds">): Promise<void>;
  dragBy(delta: Point, options?: GestureOptions): Promise<void>;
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

export function createPointerTarget(
  resolveBounds: () => Promise<Rect>,
  input: PointerInput,
): PointerTargetActions {
  return Object.freeze({
    async movePointerTo(at?: RelativePoint): Promise<void> {
      await input.movePointerTo(await resolveBounds(), at);
    },
    async click(options?: ClickOptions): Promise<void> {
      await input.clickBounds(await resolveBounds(), options);
    },
    async doubleClick(options?: ClickOptions): Promise<void> {
      await input.doubleClick(await resolveBounds(), options);
    },
    async rightClick(options?: ClickOptions): Promise<void> {
      await input.rightClick(await resolveBounds(), options);
    },
    async longPress(options?: ClickOptions): Promise<void> {
      await input.longPress(await resolveBounds(), options);
    },
    async drag(options: Omit<BoundsDragOptions, "bounds">): Promise<void> {
      const bounds = await resolveBounds();
      await input.dragBounds({ ...options, bounds });
    },
    async dragBy(delta: Point, options?: GestureOptions): Promise<void> {
      await input.dragBoundsBy(await resolveBounds(), delta, options);
    },
    async dragThrough(
      points: readonly RelativePoint[],
      options?: GestureOptions,
    ): Promise<void> {
      await input.dragBoundsThrough(await resolveBounds(), points, options);
    },
    async dragAndCancel(
      destination: DragDestination,
      options?: GestureOptions,
    ): Promise<void> {
      await input.dragBoundsAndCancel(
        await resolveBounds(),
        destination,
        options,
      );
    },
    async wheel(options: WheelOptions): Promise<void> {
      await input.wheel(await resolveBounds(), options);
    },
  });
}
