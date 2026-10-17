import { describe, expect, it } from 'vitest';
import {
  parseTwinToHostMessage,
  TWIN_MESSAGE_LIMITS,
} from '../../../src/html-export/twin/bridgeMessages';

const wheel = {
  kind: 'wheel',
  deltaX: 0,
  deltaY: 1,
  deltaMode: 0,
  clientX: 0,
  clientY: 0,
  ctrlKey: false,
  metaKey: false,
  canScrollX: false,
  canScrollY: false,
};

describe('parseTwinToHostMessage', () => {
  it.each([
    [{ type: 'crystal:ready' }],
    [{ type: 'crystal:navigate', frameId: 'f1', entryId: 'e1' }],
    [{ type: 'crystal:navigate', frameId: 'f1', entryId: '' }],
    [{ type: 'crystal:back' }],
    [
      {
        type: 'crystal:diagnostic',
        entryId: '',
        nodeId: '',
        message: 'unattributed',
      },
    ],
    [{ type: 'crystal:patch-failed', message: 'duplicate key k1' }],
    [
      {
        type: 'crystal:input',
        input: {
          kind: 'key',
          key: 'Escape',
          code: 'Escape',
          metaKey: false,
          ctrlKey: false,
          altKey: false,
          shiftKey: false,
        },
      },
    ],
    [
      {
        type: 'crystal:input',
        input: {
          kind: 'wheel',
          deltaX: 0,
          deltaY: -3.5,
          deltaMode: 0,
          clientX: 120.5,
          clientY: 40,
          ctrlKey: true,
          metaKey: false,
          canScrollX: false,
          canScrollY: true,
        },
      },
    ],
  ])(
    'accepts %j and returns a fresh object with only known fields',
    (message) => {
      const parsed = parseTwinToHostMessage({ ...message, extra: 1 });
      expect(parsed).toEqual(message);
      expect(parsed).not.toBe(message);
    },
  );

  it('drops extra fields of a nested input', () => {
    const parsed = parseTwinToHostMessage({
      type: 'crystal:input',
      input: { ...wheel, extra: 'x' },
    });
    expect(parsed).toEqual({ type: 'crystal:input', input: wheel });
  });

  it('accepts strings exactly at the limits', () => {
    const id = 'x'.repeat(TWIN_MESSAGE_LIMITS.id);
    const message = 'm'.repeat(TWIN_MESSAGE_LIMITS.message);
    expect(
      parseTwinToHostMessage({
        type: 'crystal:navigate',
        frameId: id,
        entryId: id,
      }),
    ).not.toBeNull();
    expect(
      parseTwinToHostMessage({ type: 'crystal:patch-failed', message }),
    ).not.toBeNull();
    expect(
      parseTwinToHostMessage({
        type: 'crystal:input',
        input: { ...wheel, deltaY: -TWIN_MESSAGE_LIMITS.delta },
      }),
    ).not.toBeNull();
  });

  it.each([
    null,
    undefined,
    'crystal:ready',
    42,
    [],
    { type: 'crystal:unknown' },
    { type: 'crystal:navigate', frameId: '', entryId: 'e1' },
    { type: 'crystal:navigate', frameId: 'x'.repeat(257), entryId: 'e1' },
    { type: 'crystal:navigate', frameId: 'f1' },
    { type: 'crystal:navigate', frameId: 'f1', entryId: 'x'.repeat(257) },
    { type: 'crystal:navigate', frameId: 7, entryId: 'e1' },
    {
      type: 'crystal:diagnostic',
      entryId: 'e',
      nodeId: 'n',
      message: 'm'.repeat(2001),
    },
    { type: 'crystal:diagnostic', entryId: 'e', message: 'm' },
    { type: 'crystal:patch-failed', message: 'm'.repeat(2001) },
    { type: 'crystal:patch-failed' },
    { type: 'crystal:input' },
    { type: 'crystal:input', input: null },
    { type: 'crystal:input', input: { ...wheel, kind: 'touch' } },
    { type: 'crystal:input', input: { ...wheel, deltaX: Number.NaN } },
    { type: 'crystal:input', input: { ...wheel, deltaMode: 3 } },
    {
      type: 'crystal:input',
      input: {
        ...wheel,
        deltaMode: undefined,
        clientX: undefined,
        clientY: undefined,
      },
    },
    { type: 'crystal:input', input: { ...wheel, clientX: Infinity } },
    { type: 'crystal:input', input: { ...wheel, deltaY: 1_000_001 } },
    { type: 'crystal:input', input: { ...wheel, canScrollY: 1 } },
    {
      type: 'crystal:input',
      input: {
        kind: 'key',
        key: 'a',
        code: 'KeyA',
        metaKey: 'no',
        ctrlKey: false,
        altKey: false,
        shiftKey: false,
      },
    },
    {
      type: 'crystal:input',
      input: {
        kind: 'key',
        key: 'k'.repeat(65),
        code: 'KeyA',
        metaKey: false,
        ctrlKey: false,
        altKey: false,
        shiftKey: false,
      },
    },
  ])('rejects %j', (data) => expect(parseTwinToHostMessage(data)).toBeNull());

  it('returns null instead of throwing on hostile getters and proxies', () => {
    expect(
      parseTwinToHostMessage({
        get type() {
          throw new Error('x');
        },
      }),
    ).toBeNull();
    expect(
      parseTwinToHostMessage({
        type: 'crystal:input',
        get input() {
          throw new Error('x');
        },
      }),
    ).toBeNull();
    const trap = new Proxy(
      {},
      {
        get() {
          throw new Error('x');
        },
      },
    );
    expect(parseTwinToHostMessage(trap)).toBeNull();
  });

  it('reads each field once', () => {
    let reads = 0;
    const message = {
      get type() {
        reads++;
        return reads === 1 ? 'crystal:back' : 'crystal:unknown';
      },
    };
    expect(parseTwinToHostMessage(message)).toEqual({ type: 'crystal:back' });
    expect(reads).toBe(1);
  });
});
