/**
 * One product-wide instance that has to be ACQUIRED before it exists, published
 * to every route from the moment its provider mounts.
 *
 * The workspace catalog and the workspace preview runtime are both of this
 * kind: the host injects a factory, the product acquires exactly one instance
 * from it, and that instance is `null` for a while — an IndexedDB database has
 * to open, or another acquisition has to land first. Some screens cannot
 * function without it; others merely use it when it shows up.
 *
 * Three rules make that one shape instead of two hand-written ones:
 *
 *  1. **The provider never withholds its children.** It sits above the router
 *     precisely because every route may observe the acquisition, so a storage
 *     failure must not become the whole product's failure. The blocking UI
 *     belongs to `Require`, next to the screens it actually stops.
 *  2. **The owner renders BESIDE the children, not around them.** An
 *     acquisition that lands is a state change, never a remount of the routed
 *     subtree — an open editor included.
 *  3. **Consumers OBSERVE; they do not capture at mount.** Reading the value in
 *     render and mounting on it is what makes a cold deep link work: the
 *     consumer's effect runs when the value arrives, not on whatever the first
 *     commit happened to see. A consumer that needs a non-null value mounts
 *     under `Require`; one that degrades reads `useOptionalValue`.
 *
 * `name` is the acquisition's display name, and the family's public exports are
 * expected to follow from it — `use${name}`, `useOptional${name}`,
 * `Require${name}`, `${name}Provider`. The failure messages are built from that
 * convention, so renaming an export means renaming the acquisition too.
 */

import {
  createContext,
  use,
  useState,
  type Context as ReactContext,
  type ReactNode,
} from 'react';
import { useMountEffect } from '@repo/shared/react';

/** A live instance paired with the teardown that ends it. */
export interface Acquired<T> {
  value: T;
  release(): void;
}

/**
 * Produces exactly one instance.
 *
 * `signal` aborts when the owner goes away mid-acquisition, so a multi-step
 * acquisition can stop between steps. An implementation cleans up only what it
 * built before it threw; an instance that lands after the abort is released by
 * the owner, so neither path can leak one.
 */
export type Acquire<T> = (
  signal: AbortSignal,
) => Acquired<T> | Promise<Acquired<T>>;

/**
 * What every route sees. `loading` covers both "being acquired" and "its
 * prerequisite has not arrived yet" — nothing distinguishes those for a
 * consumer, and both mean the same thing: not yet, no failure to report.
 */
export type AcquisitionState<T> =
  | { status: 'loading' }
  | { status: 'error'; error: Error }
  | { status: 'ready'; value: T };

export interface AcquisitionProviderProps<T> {
  /**
   * `null` until the acquisition can be attempted at all — a prerequisite
   * acquisition that is still loading, a host that has not supplied one.
   *
   * Captured when the owner mounts, i.e. on the first render where it is
   * non-null. Handing over a different function later does NOT re-acquire; an
   * acquisition whose input can change would key the owner on that input.
   */
  acquire: Acquire<T> | null;
  children: ReactNode;
}

export interface AcquisitionRequireProps {
  /** Rendered while the acquisition is loading — and when no provider is
   *  mounted at all, which is the same thing from here: not ready. */
  pending?: ReactNode;
  /** Rendered when the acquisition failed. Omitted means render nothing. */
  failed?: (error: Error) => ReactNode;
  children: ReactNode;
}

export interface AcquisitionContext<T> {
  /** The raw context, for tests that publish a state directly. */
  Context: ReactContext<AcquisitionState<T> | null>;
  Provider(props: AcquisitionProviderProps<T>): ReactNode;
  Require(props: AcquisitionRequireProps): ReactNode;
  /** The published state, or `null` when no provider is mounted. For consumers
   *  that must tell "still opening" from "will never open". */
  useState(): AcquisitionState<T> | null;
  /** The value once ready. Throws otherwise — mount under `Require`. */
  useValue(): T;
  /** The value once ready, otherwise `null`. For consumers that degrade. */
  useOptionalValue(): T | null;
}

function toError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}

export function createAcquisitionContext<T>(
  name: string,
): AcquisitionContext<T> {
  const Context = createContext<AcquisitionState<T> | null>(null);
  const LOADING: AcquisitionState<T> = { status: 'loading' };

  function useAcquisitionState(): AcquisitionState<T> | null {
    return use(Context);
  }

  function useValue(): T {
    const state = use(Context);
    if (!state) {
      throw new Error(`use${name} must be used within ${name}Provider.`);
    }
    if (state.status !== 'ready') {
      throw new Error(
        `use${name} requires a ready ${name}, but it is '${state.status}'. ` +
          `Render this consumer under Require${name}, or read ` +
          `useOptional${name} if it should degrade instead.`,
      );
    }
    return state.value;
  }

  function useOptionalValue(): T | null {
    const state = use(Context);
    return state?.status === 'ready' ? state.value : null;
  }

  function Provider({ acquire, children }: AcquisitionProviderProps<T>) {
    const [state, setState] = useState<AcquisitionState<T>>(LOADING);

    return (
      <Context value={state}>
        {acquire ? <Owner acquire={acquire} publish={setState} /> : null}
        {children}
      </Context>
    );
  }

  /**
   * Owns exactly one acquisition and renders nothing.
   *
   * Acquiring in the effect setup is what keeps React StrictMode's synthetic
   * cleanup honest: it tears down that setup's own instance, and the following
   * setup acquires a fresh one instead of republishing a released value.
   */
  function Owner({
    acquire,
    publish,
  }: {
    acquire: Acquire<T>;
    publish: (state: AcquisitionState<T>) => void;
  }) {
    useMountEffect(() => {
      const controller = new AbortController();
      let release: (() => void) | null = null;

      // One code path for synchronous and asynchronous acquisitions: a throw
      // from either surfaces as the same published failure.
      void Promise.resolve()
        .then(() => acquire(controller.signal))
        .then(
          (acquired) => {
            if (controller.signal.aborted) {
              acquired.release();
              return;
            }
            release = acquired.release;
            publish({ status: 'ready', value: acquired.value });
          },
          (error: unknown) => {
            if (controller.signal.aborted) return;
            publish({ status: 'error', error: toError(error) });
          },
        );

      return () => {
        controller.abort();
        // Retract before releasing, so a consumer can never be handed a value
        // whose teardown this cleanup has already run.
        publish(LOADING);
        release?.();
      };
    });

    return null;
  }

  function Require({ pending, failed, children }: AcquisitionRequireProps) {
    const state = use(Context);

    if (!state || state.status === 'loading') return <>{pending ?? null}</>;
    if (state.status === 'error') return <>{failed?.(state.error) ?? null}</>;

    return <>{children}</>;
  }

  return {
    Context,
    Provider,
    Require,
    useState: useAcquisitionState,
    useValue,
    useOptionalValue,
  };
}
