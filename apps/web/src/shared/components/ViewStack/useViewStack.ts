import { useCallback, useReducer } from 'react';

/**
 * A lightweight descriptor for one view in a {@link useViewStack} stack.
 *
 * The stack intentionally tracks only this metadata — `key` (identity, drives
 * the slide animation + lets the host pick which content to render) and an
 * optional `title` (for a header / back button). It does NOT own the view's
 * content or any state the view holds: the HOST renders the current view keyed
 * by `current.key` and keeps any survive-across-navigation state itself. That
 * way pushing a new view (e.g. a type-picker) can never destroy a sibling
 * view's state.
 */
export interface ViewStackItem {
  key: string;
  title?: string;
}

/** Slide direction: 1 = forward (push), -1 = back (pop / reset). */
export type ViewStackDirection = 1 | -1;

export interface ViewStackApi {
  /** The full stack, root at index 0, current view last. */
  stack: ViewStackItem[];
  /** The active (top-most) view. */
  current: ViewStackItem;
  /** Number of views on the stack (== `stack.length`). */
  depth: number;
  /** Whether there is a view to pop back to (`depth > 1`). */
  canPop: boolean;
  /** Direction of the most recent navigation — drives the slide animation. */
  direction: ViewStackDirection;
  /** Push a new view on top (slides forward). */
  push: (item: ViewStackItem) => void;
  /** Pop the top view (slides back). No-op at depth 1. */
  pop: () => void;
  /** Replace the whole stack with a single new root view (slides back). */
  reset: (item: ViewStackItem) => void;
}

/** Immutable navigation state — the pure core of {@link useViewStack}. */
export interface ViewStackState {
  stack: ViewStackItem[];
  direction: ViewStackDirection;
}

/** A navigation step applied to a {@link ViewStackState}. */
export type ViewStackAction =
  | { type: 'push'; item: ViewStackItem }
  | { type: 'pop' }
  | { type: 'reset'; item: ViewStackItem };

/** The initial state for a stack rooted at `root`. */
export function initViewStack(root: ViewStackItem): ViewStackState {
  return { stack: [root], direction: 1 };
}

/**
 * Pure transition for the view stack. Extracted so the navigation logic is
 * testable (unit + property-based) without a React renderer, and so the hook
 * stays a thin `useReducer` wrapper.
 *
 * - `push` appends + slides forward (direction 1).
 * - `pop` drops the top + slides back (direction -1); a no-op at depth 1
 *   (returns the SAME state reference so React bails out of the render).
 * - `reset` collapses to a single new root + slides back (direction -1).
 */
export function viewStackReducer(
  state: ViewStackState,
  action: ViewStackAction,
): ViewStackState {
  switch (action.type) {
    case 'push':
      return { stack: [...state.stack, action.item], direction: 1 };
    case 'pop':
      return state.stack.length > 1
        ? { stack: state.stack.slice(0, -1), direction: -1 }
        : state;
    case 'reset':
      return { stack: [action.item], direction: -1 };
  }
}

/**
 * A local "stack of views" for master-detail / drill-down navigation inside a
 * panel or popover. State-lifted by design — see {@link ViewStackItem}.
 *
 * The host pairs this with {@link import('./ViewStackView').ViewStackView} to
 * render the current view's content with a horizontal slide keyed by
 * `current.key`.
 */
export function useViewStack(root: ViewStackItem): ViewStackApi {
  const [state, dispatch] = useReducer(viewStackReducer, root, initViewStack);

  const push = useCallback((item: ViewStackItem) => {
    dispatch({ type: 'push', item });
  }, []);

  const pop = useCallback(() => {
    dispatch({ type: 'pop' });
  }, []);

  const reset = useCallback((item: ViewStackItem) => {
    dispatch({ type: 'reset', item });
  }, []);

  const { stack, direction } = state;

  return {
    stack,
    current: stack[stack.length - 1],
    depth: stack.length,
    canPop: stack.length > 1,
    direction,
    push,
    pop,
    reset,
  };
}
