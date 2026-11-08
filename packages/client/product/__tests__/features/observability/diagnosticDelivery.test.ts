import { expect, it, vi } from 'vitest';
import { createDiagnosticDelivery } from '@/features/observability/diagnosticDelivery';

const event = (owner: string) => ({
  type: undefined,
  event_id: crypto.randomUUID().replaceAll('-', ''),
  platform: 'javascript' as const,
  level: 'error' as const,
  user: { id: owner },
});
it('persists offline across restart and never drains account A using B admission', async () => {
  const databaseName = crypto.randomUUID();
  const send = vi.fn(
    async (_url: RequestInfo | URL, _options?: RequestInit) =>
      new Response('', { status: 200 }),
  );
  let online = false;
  const config = {
    databaseName,
    dsn: 'http://public@localhost:9876/1',
    reserve: async () => ({ allowed: true, expiresAt: Date.now() + 5000 }),
    fetch: send,
    online: () => online,
  };
  const first = createDiagnosticDelivery(config);
  first.setIdentity('a');
  first.setGeneration('consent-one');
  first.setCollectionIdentity({
    subjectId: 'a',
    generation: 'consent-one',
    expiresAt: Date.now() + 60000,
  });
  await first.capture(event('a'));
  await first.close();
  const second = createDiagnosticDelivery(config);
  second.setIdentity('b');
  second.setGeneration('consent-one');
  second.setCollectionIdentity({
    subjectId: 'b',
    generation: 'consent-one',
    expiresAt: Date.now() + 60000,
  });
  online = true;
  await second.flush();
  expect(send).not.toHaveBeenCalled();
  second.setIdentity('a');
  second.setGeneration('consent-one');
  await second.flush();
  expect(send).not.toHaveBeenCalled();
  expect(await second.pending()).toBe(0);
  await second.close();
});
it('retains an uncertain delivery and denies stale grants after account switching', async () => {
  let release: (value: {
    allowed: boolean;
    expiresAt: number;
  }) => void = () => {};
  const reserve = vi.fn(
    () =>
      new Promise<{ allowed: boolean; expiresAt: number }>((resolve) => {
        release = resolve;
      }),
  );
  const send = vi.fn(
    async (_url: RequestInfo | URL, _options?: RequestInit) =>
      new Response('', { status: 200 }),
  );
  const delivery = createDiagnosticDelivery({
    databaseName: crypto.randomUUID(),
    dsn: 'http://public@localhost:9876/1',
    reserve,
    fetch: send,
    online: () => true,
  });
  delivery.setIdentity('a');
  delivery.setGeneration('consent-one');
  delivery.setCollectionIdentity({
    subjectId: 'a',
    generation: 'consent-one',
    expiresAt: Date.now() + 60000,
  });
  await delivery.capture(event('a'));
  const flush = delivery.flush();
  await vi.waitFor(() => expect(reserve).toHaveBeenCalled());
  delivery.setIdentity('b');
  delivery.setCollectionIdentity({
    subjectId: 'b',
    generation: 'consent-one',
    expiresAt: Date.now() + 60000,
  });
  delivery.setGeneration('consent-one');
  release({ allowed: true, expiresAt: Date.now() + 5000 });
  await flush;
  expect(send).not.toHaveBeenCalled();
  expect(await delivery.pending()).toBe(0);
  await delivery.close();
});
it('quarantines a permanently rejected event without spending retry quota or blocking neighbours', async () => {
  const send = vi.fn(
    async (_url: unknown, options?: RequestInit) =>
      new Response('', {
        status: String(options?.body).includes('0'.repeat(32)) ? 400 : 200,
      }),
  );
  const reserve = vi.fn(async () => ({
    allowed: true,
    expiresAt: Date.now() + 5000,
  }));
  const delivery = createDiagnosticDelivery({
    databaseName: crypto.randomUUID(),
    dsn: 'http://public@localhost:9876/1',
    reserve,
    fetch: send,
    online: () => true,
  });
  delivery.setIdentity('a');
  delivery.setGeneration('consent-one');
  delivery.setCollectionIdentity({
    subjectId: 'a',
    generation: 'consent-one',
    expiresAt: Date.now() + 60000,
  });
  await delivery.capture({ ...event('a'), event_id: '0'.repeat(32) });
  await delivery.capture({ ...event('a'), event_id: 'f'.repeat(32) });
  await delivery.flush();
  await delivery.flush();
  expect(send).toHaveBeenCalledTimes(2);
  expect(reserve).toHaveBeenCalledTimes(2);
  expect((await delivery.health()).quarantined).toBe(1);
  await delivery.close();
});
it('expires old diagnostics before admission even if no new error is captured', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const send = vi.fn(
    async (_url: RequestInfo | URL, _options?: RequestInit) =>
      new Response('', { status: 200 }),
  );
  const reserve = vi.fn(async () => ({
    allowed: true,
    expiresAt: Date.now() + 5000,
  }));
  const delivery = createDiagnosticDelivery({
    databaseName: crypto.randomUUID(),
    dsn: 'http://public@localhost:9876/1',
    reserve,
    fetch: send,
    online: () => true,
  });
  try {
    delivery.setIdentity('a');
    delivery.setGeneration('consent-one');
    delivery.setCollectionIdentity({
      subjectId: 'a',
      generation: 'consent-one',
      expiresAt: Date.now() + 60000,
    });
    await delivery.capture(event('a'));
    vi.setSystemTime(Date.now() + 31 * 86400000);
    await delivery.flush();
    expect(send).not.toHaveBeenCalled();
    expect(reserve).not.toHaveBeenCalled();
    expect((await delivery.health()).expired).toBe(1);
  } finally {
    await delivery.close();
    vi.useRealTimers();
  }
});
it('joins the next account drain when identity changes during a pending reservation', async () => {
  let release: (value: {
    allowed: boolean;
    expiresAt: number;
  }) => void = () => {};
  const reserve = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    )
    .mockImplementation(async () => ({
      allowed: true,
      expiresAt: Date.now() + 5000,
    }));
  const send = vi.fn(
    async (_url: RequestInfo | URL, _options?: RequestInit) =>
      new Response('', { status: 200 }),
  );
  const delivery = createDiagnosticDelivery({
    databaseName: crypto.randomUUID(),
    dsn: 'http://public@localhost:9876/1',
    reserve,
    fetch: send,
    online: () => true,
  });
  delivery.setIdentity('a');
  delivery.setGeneration('consent-one');
  delivery.setCollectionIdentity({
    subjectId: 'a',
    generation: 'consent-one',
    expiresAt: Date.now() + 60000,
  });
  await delivery.capture(event('a'));
  await delivery.capture(event('b'));
  const previous = delivery.flush();
  await vi.waitFor(() => expect(reserve).toHaveBeenCalledTimes(1));
  delivery.setIdentity('b');
  delivery.setCollectionIdentity({
    subjectId: 'b',
    generation: 'consent-one',
    expiresAt: Date.now() + 60000,
  });
  delivery.setGeneration('consent-one');
  await delivery.capture(event('b'));
  const next = delivery.flush();
  release({ allowed: true, expiresAt: Date.now() + 5000 });
  await next;
  expect(send).toHaveBeenCalledTimes(1);
  expect(
    JSON.parse(String(send.mock.calls[0]?.[1]?.body).trim().split('\n')[2]!),
  ).toMatchObject({ user: { id: 'b' } });
  expect(await delivery.pending()).toBe(0);
  await previous;
  await delivery.close();
});

it('collects under the original offline receipt while delivery is paused and resumes after restart', async () => {
  const databaseName = crypto.randomUUID();
  let live = false;
  const send = vi.fn(
    async (_url: RequestInfo | URL, _options?: RequestInit) =>
      new Response('', { status: 200 }),
  );
  const reserve = vi.fn(async () => ({
    allowed: true,
    expiresAt: Date.now() + 5000,
  }));
  const config = {
    databaseName,
    dsn: 'http://public@localhost:9876/1',
    reserve,
    fetch: send,
    online: () => true,
    collectionAllowed: async () => true,
    deliveryAllowed: () => live,
  };
  const receipt = {
    subjectId: 'a',
    generation: 'original-generation',
    expiresAt: Date.now() + 60000,
  };
  const first = createDiagnosticDelivery(config);
  first.setCollectionIdentity(receipt);
  first.pause();
  await first.capture(event('a'), receipt);
  await first.flush();
  expect(await first.pending()).toBe(1);
  expect(reserve).not.toHaveBeenCalled();
  await first.close();
  const second = createDiagnosticDelivery(config);
  second.setCollectionIdentity(receipt);
  second.setIdentity('a');
  second.setGeneration('original-generation');
  live = true;
  await second.flush();
  expect(send).toHaveBeenCalledTimes(1);
  expect(String(send.mock.calls[0]?.[1]?.body)).toContain('"id":"a"');
  await second.close();
});

it('rejects an expired or withdrawn receipt and never relabels a delayed capture', async () => {
  let release!: (allowed: boolean) => void;
  const delivery = createDiagnosticDelivery({
    databaseName: crypto.randomUUID(),
    dsn: 'http://public@localhost:9876/1',
    reserve: async () => ({ allowed: true, expiresAt: Date.now() + 5000 }),
    collectionAllowed: () =>
      new Promise<boolean>((resolve) => {
        release = resolve;
      }),
  });
  const original = {
    subjectId: 'a',
    generation: 'one',
    expiresAt: Date.now() + 60000,
  };
  delivery.setCollectionIdentity(original);
  const pending = delivery.capture(event('a'), original);
  await vi.waitFor(() => expect(release).toBeTypeOf('function'));
  delivery.setCollectionIdentity({
    subjectId: 'b',
    generation: 'two',
    expiresAt: Date.now() + 60000,
  });
  release(true);
  await pending;
  expect(await delivery.pending()).toBe(0);
  delivery.setCollectionIdentity({ ...original, expiresAt: Date.now() - 1 });
  await delivery.capture(event('a'), original);
  expect(await delivery.pending()).toBe(0);
  delivery.setCollectionIdentity(null);
  await delivery.settle();
  await delivery.close();
});

it('rechecks fresh permission before admission and after a held reservation', async () => {
  let live = false;
  let release!: (grant: { allowed: boolean; expiresAt: number }) => void;
  const reserve = vi.fn(
    () =>
      new Promise<{ allowed: boolean; expiresAt: number }>((resolve) => {
        release = resolve;
      }),
  );
  const send = vi.fn(
    async (_url: RequestInfo | URL, _options?: RequestInit) =>
      new Response('', { status: 200 }),
  );
  const delivery = createDiagnosticDelivery({
    databaseName: crypto.randomUUID(),
    dsn: 'http://public@localhost:9876/1',
    reserve,
    fetch: send,
    online: () => true,
    collectionAllowed: async () => true,
    deliveryAllowed: () => live,
  });
  const receipt = {
    subjectId: 'a',
    generation: 'one',
    expiresAt: Date.now() + 60000,
  };
  delivery.setCollectionIdentity(receipt);
  delivery.setIdentity('a');
  delivery.setGeneration('one');
  await delivery.capture(event('a'), receipt);
  await delivery.flush();
  expect(reserve).not.toHaveBeenCalled();
  live = true;
  const flushing = delivery.flush();
  await vi.waitFor(() => expect(reserve).toHaveBeenCalledTimes(1));
  live = false;
  release({ allowed: true, expiresAt: Date.now() + 5000 });
  await flushing;
  expect(send).not.toHaveBeenCalled();
  expect(await delivery.pending()).toBe(1);
  await delivery.close();
});

it('honors a durable denial from another instance before collecting or spending admission', async () => {
  const reserve = vi.fn(async () => ({
    allowed: true,
    expiresAt: Date.now() + 5000,
  }));
  const config = {
    databaseName: crypto.randomUUID(),
    dsn: 'http://public@localhost:9876/1',
    reserve,
    online: () => true,
    collectionAllowed: async () => true,
    deliveryAllowed: () => true,
  };
  const active = createDiagnosticDelivery(config);
  const denial = createDiagnosticDelivery(config);
  const receipt = {
    subjectId: 'a',
    generation: 'one',
    expiresAt: Date.now() + 60000,
  };
  try {
    active.setCollectionIdentity(receipt);
    active.setIdentity('a');
    active.setGeneration('one');
    await active.capture(event('a'), receipt);
    denial.setCollectionIdentity(null);
    await denial.settle();
    await active.capture(event('a'), receipt);
    await active.flush();
    expect(reserve).not.toHaveBeenCalled();
    expect(await active.pending()).toBe(0);
  } finally {
    await active.close();
    await denial.close();
  }
});

it('stops a capture whose receipt expires while durable permission is being checked', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  let release!: (allowed: boolean) => void;
  const delivery = createDiagnosticDelivery({
    databaseName: crypto.randomUUID(),
    dsn: 'http://public@localhost:9876/1',
    reserve: async () => ({ allowed: true, expiresAt: Date.now() + 5000 }),
    collectionAllowed: () =>
      new Promise<boolean>((resolve) => {
        release = resolve;
      }),
  });
  try {
    const receipt = {
      subjectId: 'a',
      generation: 'one',
      expiresAt: Date.now() + 1000,
    };
    delivery.setCollectionIdentity(receipt);
    const capture = delivery.capture(event('a'), receipt);
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    vi.setSystemTime(Date.now() + 2000);
    release(true);
    await capture;
    expect(await delivery.pending()).toBe(0);
  } finally {
    await delivery.close();
    vi.useRealTimers();
  }
});

it('bounds a stalled HTTP attempt and retries the same error using a new admission', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  const signals: AbortSignal[] = [];
  const bodies: string[] = [];
  let attemptStarted = 0;
  const reserve = vi.fn(async () => {
    attemptStarted = Date.now();
    return { allowed: true, expiresAt: Date.now() + 60000 };
  });
  const send = vi.fn(async (_url: RequestInfo | URL, options?: RequestInit) => {
    signals.push(options!.signal!);
    bodies.push(String(options!.body));
    if (signals.length > 1) return new Response('', { status: 200 });
    return new Promise<Response>((_resolve, reject) => {
      options!.signal!.addEventListener(
        'abort',
        () => reject(options!.signal!.reason),
        { once: true },
      );
    });
  });
  const delivery = createDiagnosticDelivery({
    databaseName: crypto.randomUUID(),
    dsn: 'http://public@localhost:9876/1',
    reserve,
    fetch: send,
    online: () => true,
  });
  try {
    delivery.setCollectionIdentity({
      subjectId: 'a',
      generation: 'one',
      expiresAt: Date.now() + 86400000,
    });
    delivery.setIdentity('a');
    delivery.setGeneration('one');
    await delivery.capture(event('a'));
    const flushing = delivery.flush();
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    await vi.advanceTimersByTimeAsync(59999 - (Date.now() - attemptStarted));
    expect(signals[0]!.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(signals[0]!.aborted).toBe(true);
    await flushing;
    expect(await delivery.pending()).toBe(1);
    await vi.advanceTimersByTimeAsync(1000);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    await delivery.flush();
    expect(bodies[1]).toBe(bodies[0]);
    expect(reserve).toHaveBeenCalledTimes(2);
    expect(reserve.mock.calls[0]).not.toEqual(reserve.mock.calls[1]);
    expect(await delivery.pending()).toBe(0);
  } finally {
    delivery.pause();
    await delivery.close();
    vi.useRealTimers();
  }
});

it.each(['admission', 'body'] as const)(
  'bounds stalled %s and ignores its late completion',
  async (stage) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    let release!: () => void;
    let attemptStarted = 0;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const reserve = vi.fn(async () => {
      attemptStarted = Date.now();
      if (stage === 'admission') await blocked;
      return { allowed: true, expiresAt: Date.now() + 60000 };
    });
    let signal: AbortSignal | undefined;
    const send = vi.fn(
      async (_url: RequestInfo | URL, options?: RequestInit) => {
        signal = options!.signal!;
        return new Response(new ReadableStream({ cancel: () => blocked }), {
          status: 200,
        });
      },
    );
    const delivery = createDiagnosticDelivery({
      databaseName: crypto.randomUUID(),
      dsn: 'http://public@localhost:9876/1',
      reserve,
      fetch: send,
      online: () => true,
    });
    try {
      delivery.setCollectionIdentity({
        subjectId: 'a',
        generation: 'one',
        expiresAt: Date.now() + 86400000,
      });
      delivery.setIdentity('a');
      delivery.setGeneration('one');
      await delivery.capture(event('a'));
      const flushing = delivery.flush();
      await vi.waitFor(() =>
        expect(stage === 'admission' ? reserve : send).toHaveBeenCalledTimes(1),
      );
      await vi.advanceTimersByTimeAsync(60000 - (Date.now() - attemptStarted));
      await flushing;
      expect(await delivery.pending()).toBe(1);
      delivery.pause();
      release();
      await Promise.resolve();
      if (stage === 'admission') expect(send).not.toHaveBeenCalled();
      else expect(signal!.aborted).toBe(true);
    } finally {
      delivery.pause();
      release();
      await delivery.close();
      vi.useRealTimers();
    }
  },
);

it('withdrawal immediately releases a stalled attempt even when HTTP ignores abort', async () => {
  let signal: AbortSignal | undefined;
  const send = vi.fn(async (_url: RequestInfo | URL, options?: RequestInit) => {
    signal = options!.signal!;
    return new Promise<Response>(() => {});
  });
  const delivery = createDiagnosticDelivery({
    databaseName: crypto.randomUUID(),
    dsn: 'http://public@localhost:9876/1',
    reserve: async () => ({ allowed: true, expiresAt: Date.now() + 5000 }),
    fetch: send,
    online: () => true,
  });
  try {
    delivery.setCollectionIdentity({
      subjectId: 'a',
      generation: 'one',
      expiresAt: Date.now() + 60000,
    });
    delivery.setIdentity('a');
    delivery.setGeneration('one');
    await delivery.capture(event('a'));
    const flushing = delivery.flush();
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    delivery.setCollectionIdentity(null);
    expect(signal!.aborted).toBe(true);
    await flushing;
    await delivery.settle();
    expect(await delivery.pending()).toBe(0);
  } finally {
    await delivery.close();
  }
});
