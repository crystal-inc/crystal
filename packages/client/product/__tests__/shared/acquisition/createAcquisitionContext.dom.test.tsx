import { StrictMode, type ReactNode } from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useMountEffect } from '@repo/shared/react';
import {
  createAcquisitionContext,
  type Acquired,
} from '@/shared/acquisition/createAcquisitionContext';

interface Instance {
  id: number;
}

/** One acquisition source whose landings and releases can be counted. */
function source() {
  let nextId = 1;
  const acquired: number[] = [];
  const released: number[] = [];

  const land = (id: number): Acquired<Instance> => {
    acquired.push(id);
    return {
      value: { id },
      release: () => released.push(id),
    };
  };

  return {
    acquired,
    released,
    live: () => acquired.filter((id) => !released.includes(id)),
    /** Lands immediately, in the microtask the owner acquires on. */
    now: () => () => land(nextId++),
    /** Lands only when `resolve()` is called — before or after the owner asks. */
    deferred: () => {
      const id = nextId++;
      let settle!: (instance: Acquired<Instance>) => void;
      const landing = new Promise<Acquired<Instance>>((resolve) => {
        settle = resolve;
      });
      return {
        acquire: () => landing,
        resolve: () => settle(land(id)),
      };
    },
    failing: (error: Error) => () => Promise.reject(error),
  };
}

function Mounted({ label }: { label: string }) {
  return <p>{label}</p>;
}

afterEach(cleanup);

describe('createAcquisitionContext', () => {
  it('never withholds the provider’s children, in any state', async () => {
    const acquisition = createAcquisitionContext<Instance>('Thing');
    const failures = source();

    function Probe() {
      const state = acquisition.useState();
      return <p>{`children rendered: ${state?.status ?? 'no provider'}`}</p>;
    }

    render(
      <acquisition.Provider acquire={failures.failing(new Error('nope'))}>
        <Probe />
      </acquisition.Provider>,
    );

    // A route that does not need this acquisition must not be replaced by its
    // failure — that is the whole reason the provider sits above the router.
    expect(screen.getByText('children rendered: loading')).toBeTruthy();
    expect(await screen.findByText('children rendered: error')).toBeTruthy();
  });

  it('routes each state to the gate slot that states it', async () => {
    const acquisition = createAcquisitionContext<Instance>('Thing');
    const instances = source();
    const deferred = instances.deferred();

    const gate = (children: ReactNode) => (
      <acquisition.Provider acquire={deferred.acquire}>
        <acquisition.Require
          pending={<p role='status'>waiting</p>}
          failed={(error) => <p role='alert'>{error.message}</p>}
        >
          {children}
        </acquisition.Require>
      </acquisition.Provider>
    );

    render(gate(<Mounted label='gated' />));

    expect(screen.getByRole('status').textContent).toBe('waiting');
    expect(screen.queryByText('gated')).toBeNull();

    deferred.resolve();

    expect(await screen.findByText('gated')).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('reports a failed acquisition through the failed slot', async () => {
    const acquisition = createAcquisitionContext<Instance>('Thing');
    const instances = source();

    render(
      <acquisition.Provider acquire={instances.failing(new Error('blocked'))}>
        <acquisition.Require
          pending={<p role='status'>waiting</p>}
          failed={(error) => <p role='alert'>{error.message}</p>}
        >
          <Mounted label='gated' />
        </acquisition.Require>
      </acquisition.Provider>,
    );

    expect((await screen.findByRole('alert')).textContent).toBe('blocked');
    expect(screen.queryByText('gated')).toBeNull();
  });

  it('renders nothing for the states a gate declares no slot for', async () => {
    const acquisition = createAcquisitionContext<Instance>('Thing');
    const instances = source();

    const { container } = render(
      <acquisition.Provider acquire={instances.failing(new Error('blocked'))}>
        <acquisition.Require>
          <Mounted label='gated' />
        </acquisition.Require>
      </acquisition.Provider>,
    );

    // A gate around a side effect rather than a screen has nothing to show for
    // either pre-ready state.
    await waitFor(() => expect(container.textContent).toBe(''));
  });

  it('mounts a gated consumer when the acquisition lands, however late', async () => {
    const acquisition = createAcquisitionContext<Instance>('Thing');
    const instances = source();
    const deferred = instances.deferred();
    const observed: number[] = [];

    function Consumer() {
      const value = acquisition.useValue();
      useMountEffect(() => {
        observed.push(value.id);
      });
      return null;
    }

    render(
      <acquisition.Provider acquire={deferred.acquire}>
        <acquisition.Require>
          <Consumer />
        </acquisition.Require>
      </acquisition.Provider>,
    );

    // The whole point of observing rather than capturing at mount: a consumer
    // that commits before the acquisition still runs, exactly once, when it
    // arrives.
    expect(observed).toEqual([]);

    deferred.resolve();

    await waitFor(() => expect(observed).toEqual([instances.acquired[0]]));
  });

  it('acquires nothing until an acquire function exists, and does not remount children when one appears', async () => {
    const acquisition = createAcquisitionContext<Instance>('Thing');
    const instances = source();
    let mounts = 0;

    function Probe() {
      const value = acquisition.useOptionalValue();
      useMountEffect(() => {
        mounts += 1;
      });
      return <p>{value ? 'value present' : 'value absent'}</p>;
    }

    const tree = (acquire: (() => Acquired<Instance>) | null) => (
      <acquisition.Provider acquire={acquire}>
        <Probe />
      </acquisition.Provider>
    );

    const view = render(tree(null));

    expect(screen.getByText('value absent')).toBeTruthy();
    expect(instances.acquired).toEqual([]);
    const mountsBeforeAcquire = mounts;

    view.rerender(tree(instances.now()));

    expect(await screen.findByText('value present')).toBeTruthy();
    // A prerequisite arriving is a state change, never a remount of the routed
    // subtree an open editor lives in.
    expect(mounts).toBe(mountsBeforeAcquire);
  });

  it('releases an instance that lands after its owner is gone, and publishes nothing', async () => {
    const acquisition = createAcquisitionContext<Instance>('Thing');
    const instances = source();
    const deferred = instances.deferred();

    function Probe() {
      const value = acquisition.useOptionalValue();
      return <p>{value ? 'value present' : 'value absent'}</p>;
    }

    const view = render(
      <acquisition.Provider acquire={deferred.acquire}>
        <Probe />
      </acquisition.Provider>,
    );

    view.unmount();
    deferred.resolve();

    await waitFor(() => expect(instances.released).toEqual(instances.acquired));
    expect(instances.live()).toEqual([]);
  });

  it('publishes exactly one live instance under StrictMode', async () => {
    const acquisition = createAcquisitionContext<Instance>('Thing');
    const instances = source();
    const published: number[] = [];

    function Probe() {
      const value = acquisition.useValue();
      published.push(value.id);
      return <p>value present</p>;
    }

    const view = render(
      <StrictMode>
        <acquisition.Provider acquire={instances.now()}>
          <acquisition.Require>
            <Probe />
          </acquisition.Require>
        </acquisition.Provider>
      </StrictMode>,
    );

    expect(await screen.findByText('value present')).toBeTruthy();
    // The discarded setup releases its own instance; what consumers see is a
    // live one, never a released leftover.
    expect(instances.live()).toHaveLength(1);
    expect(published.at(-1)).toBe(instances.live()[0]);

    view.unmount();

    await waitFor(() => expect(instances.live()).toEqual([]));
  });

  it('names the acquisition and the way out in its failure messages', () => {
    const acquisition = createAcquisitionContext<Instance>('Thing');
    const instances = source();
    const deferred = instances.deferred();

    function Strict() {
      acquisition.useValue();
      return null;
    }

    expect(() => render(<Strict />)).toThrow(/useThing.*ThingProvider/s);

    expect(() =>
      render(
        <acquisition.Provider acquire={deferred.acquire}>
          <Strict />
        </acquisition.Provider>,
      ),
    ).toThrow(/RequireThing.*useOptionalThing/s);
  });
});
