/** Values for each corner, ordered clockwise from the top left. */
export interface CornerValues<T> {
  readonly topLeft: T;
  readonly topRight: T;
  readonly bottomRight: T;
  readonly bottomLeft: T;
}
