import { expect, it } from 'vitest';
import { createSharedResourceBudget } from '../../../src/render-core/resource-budget/SharedResourceBudget';

it('retargets two independent contexts from actual geometry without claiming ACK reclaim', async () => {
  const writes: Array<{ id: string; bytes: number }> = [];
  const owner = createSharedResourceBudget();
  const register = (id: string, width: number) =>
    owner.register({
      identity: { id, generation: 1, domain: 'canvas-gpu' },
      referenceBytes: 100,
      representableMinimumBytes: 10,
      geometry: { deviceWidth: width, deviceHeight: 10, visible: true },
      apply: async (intent) => {
        writes.push({ id, bytes: intent.targetBytes });
        return { revision: intent.revision, hostInstance: id };
      },
      trim: async () => {},
    });
  const main = register('main', 30);
  const side = register('side', 10);
  await owner.whenIdle();
  expect(owner.read().owners.map((value) => value.targetBytes)).toEqual([
    145, 55,
  ]);
  expect(owner.read().owners.map((value) => value.appliedBytes)).toEqual([
    100, 55,
  ]);
  side.update({ deviceWidth: 30, deviceHeight: 10, visible: true });
  main.update({ deviceWidth: 10, deviceHeight: 10, visible: true });
  await owner.whenIdle();
  expect(owner.read().owners.map((value) => value.targetBytes)).toEqual([
    55, 145,
  ]);
  expect(writes.filter((value) => value.id === 'main').at(-1)?.bytes).toBe(55);
  expect(owner.read().physicalReclaimedBytes).toBeNull();
  expect(owner.read().owners.map((value) => value.appliedBytes)).toEqual([
    55, 100,
  ]);
  expect(writes.some((value) => value.bytes > 100)).toBe(false);
  expect(owner.read().owners[0]?.reservationBytes).toBe(100);
  main.release();
  side.release();
  await owner.whenIdle();
  expect(owner.read().owners).toEqual([]);
  owner.dispose();
});

it('keeps a single context at its reference and trims an inactive owner once before cold return', async () => {
  const intents: number[] = [];
  let trims = 0;
  const owner = createSharedResourceBudget();
  const main = owner.register({
    identity: { id: 'main', generation: 1, domain: 'canvas' },
    referenceBytes: 100,
    representableMinimumBytes: 10,
    geometry: { deviceWidth: 10, deviceHeight: 10, visible: true },
    apply: async (intent) => {
      intents.push(intent.targetBytes);
      return { revision: intent.revision, hostInstance: 'main' };
    },
    trim: async () => {
      trims++;
    },
  });
  await owner.whenIdle();
  main.update({ deviceWidth: 1000, deviceHeight: 1000, visible: true });
  await owner.whenIdle();
  expect(intents).toEqual([]);
  const side = owner.register({
    identity: { id: 'side', generation: 1, domain: 'canvas' },
    referenceBytes: 100,
    representableMinimumBytes: 10,
    geometry: { deviceWidth: 1000, deviceHeight: 1000, visible: true },
    apply: async (intent) => ({
      revision: intent.revision,
      hostInstance: 'side',
    }),
  });
  await owner.whenIdle();
  main.update({ deviceWidth: 1000, deviceHeight: 1000, visible: false });
  await owner.whenIdle();
  main.update({ deviceWidth: 900, deviceHeight: 1000, visible: false });
  await owner.whenIdle();
  expect(trims).toBe(1);
  expect(owner.read().owners.map((value) => value.appliedBytes)).toEqual([
    10, 100,
  ]);
  main.update({ deviceWidth: 1000, deviceHeight: 1000, visible: true });
  await owner.whenIdle();
  expect(owner.read().owners.map((value) => value.appliedBytes)).toEqual([
    100, 100,
  ]);
  side.release();
  main.release();
  owner.dispose();
});

it('keeps one latest pending geometry while an applied quota barrier is unresolved', async () => {
  const writes: number[] = [];
  let finish: (() => void) | null = null;
  const owner = createSharedResourceBudget();
  const main = owner.register({
    identity: { id: 'main', generation: 1, domain: 'canvas' },
    referenceBytes: 100,
    representableMinimumBytes: 10,
    geometry: { deviceWidth: 10, deviceHeight: 10, visible: true },
    apply: async (intent) => {
      writes.push(intent.targetBytes);
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      return { revision: intent.revision, hostInstance: 'main' };
    },
  });
  const side = owner.register({
    identity: { id: 'side', generation: 1, domain: 'canvas' },
    referenceBytes: 100,
    representableMinimumBytes: 10,
    geometry: { deviceWidth: 30, deviceHeight: 10, visible: true },
    apply: async (intent) => ({
      revision: intent.revision,
      hostInstance: 'side',
    }),
  });
  await Promise.resolve();
  await Promise.resolve();
  expect(writes).toEqual([55]);
  for (let width = 1; width <= 500; width++)
    main.update({ deviceWidth: width, deviceHeight: 10, visible: true });
  main.release();
  finish!();
  await owner.whenIdle();
  expect(writes).toEqual([55]);
  expect(owner.read().retiredReservationBytes).toBe(100);
  side.release();
  owner.dispose();
});

it('leaves calibrated policy in reference fallback until all minima are genuinely qualified', async () => {
  const owner = createSharedResourceBudget({
    mode: 'calibrated',
    aggregateBytes: 100,
  });
  const register = (id: string) =>
    owner.register({
      identity: { id, generation: 1, domain: 'canvas' },
      referenceBytes: 100,
      representableMinimumBytes: 10,
      geometry: { deviceWidth: 10, deviceHeight: 10, visible: true },
      apply: async (intent) => ({
        revision: intent.revision,
        hostInstance: id,
      }),
    });
  const main = register('main');
  const side = register('side');
  await owner.whenIdle();
  expect(owner.read().owners.map((value) => value.minimumBytes)).toEqual([
    null,
    null,
  ]);
  expect(owner.read().owners.map((value) => value.appliedBytes)).toEqual([
    100, 100,
  ]);
  main.update(
    { deviceWidth: 10, deviceHeight: 10, visible: true },
    { minimumBytes: 10, demandBytes: 70 },
  );
  side.update(
    { deviceWidth: 10, deviceHeight: 10, visible: true },
    { minimumBytes: 10, demandBytes: 30 },
  );
  await owner.whenIdle();
  expect(owner.read().owners.map((value) => value.appliedBytes)).toEqual([
    70, 30,
  ]);
  main.release();
  side.release();
  owner.dispose();
});

it('leaves spare capacity unassigned when current qualified demands fit below the calibrated envelope', async () => {
  const owner = createSharedResourceBudget({
    mode: 'calibrated',
    aggregateBytes: 200,
  });
  for (const [id, demand] of [
    ['main', 70],
    ['side', 30],
  ] as const)
    owner.register({
      identity: { id, generation: 1, domain: 'canvas' },
      referenceBytes: 100,
      representableMinimumBytes: 10,
      minimumBytes: 10,
      demandBytes: demand,
      geometry: { deviceWidth: 10, deviceHeight: 10, visible: true },
      apply: async (intent) => ({
        revision: intent.revision,
        hostInstance: id,
      }),
    });
  await owner.whenIdle();
  expect(owner.read().owners.map((value) => value.targetBytes)).toEqual([
    70, 30,
  ]);
  expect(owner.read().owners.map((value) => value.appliedBytes)).toEqual([
    70, 30,
  ]);
  owner.dispose();
});
