import { describe, expect, it } from 'vitest';
import {
  MAX_TWIN_PATCH_CHARS,
  MAX_TWIN_VIEWPORT,
  parseHostToTwinMessage,
  parseTwinToHostMessage,
  TWIN_MESSAGE_LIMITS,
} from '../../../src/html-export/twin/bridgeMessages';
import { parseResponsiveDocument } from '../../../src/html-export/twin/parseResponsiveDocument';
import type { TwinPatch } from '../../../src/html-export/twin/types';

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
  it('preserves the known fields of each canonical message in fresh records', () => {
    const canonical = [
      { type: 'crystal:ready' },
      { type: 'crystal:navigate', frameId: 'f1', entryId: 'e1' },
      { type: 'crystal:navigate', frameId: 'f1', entryId: '' },
      { type: 'crystal:back' },
      {
        type: 'crystal:diagnostic',
        entryId: '',
        nodeId: '',
        message: 'unattributed',
      },
      { type: 'crystal:patch-failed', message: 'duplicate key k1' },
      { type: 'crystal:select', key: 'n1', nodeId: 'n1' },
      { type: 'crystal:select', key: '["i1",3]', nodeId: 'src-7' },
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
    ];
    const withExtra = canonical.map((message) => ({ ...message, extra: 1 }));
    const parsed = withExtra.map(parseTwinToHostMessage);
    expect(parsed).toEqual(canonical);
    expect(parsed.every((message, index) => message !== withExtra[index])).toBe(
      true,
    );
  });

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
    expect(
      parseTwinToHostMessage({
        type: 'crystal:select',
        key: 'k'.repeat(TWIN_MESSAGE_LIMITS.occurrence),
        nodeId: id,
      }),
    ).not.toBeNull();
  });

  it('rejects malformed, unsupported and out-of-range twin messages', () => {
    const invalid = [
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
      { type: 'crystal:select', key: 'n1' },
      { type: 'crystal:select', nodeId: 'n1' },
      { type: 'crystal:select', key: '', nodeId: 'n1' },
      { type: 'crystal:select', key: 'n1', nodeId: '' },
      { type: 'crystal:select', key: 'k'.repeat(513), nodeId: 'n1' },
      { type: 'crystal:select', key: 'n1', nodeId: 'x'.repeat(257) },
      { type: 'crystal:select', key: 7, nodeId: 'n1' },
      { type: 'crystal:select', key: ['n1'], nodeId: 'n1' },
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
    ];
    expect(invalid.map(parseTwinToHostMessage)).toEqual(
      invalid.map(() => null),
    );
  });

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

const model = {
  roots: ['r'],
  width: 100,
  height: 80,
  nodes: [
    {
      key: 'r',
      source: { x: 0, y: 0, width: 100, height: 80, rotation: 0 },
      affine: { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 },
      children: [],
      constraints: { horizontal: 'min', vertical: 'min' },
      constrainsChildren: true,
      paint: { primitive: 'rect', corners: {}, borders: [] },
    },
  ],
};

const twinPatch: TwinPatch = {
  bodyHtml: '<div class="crystal-node" data-crystal-key="r"></div>',
  lookCss: '',
  behaviorCss: '[data-crystal-id="r"]>.crystal-body{color:red}',
  model: model as unknown as TwinPatch['model'],
  entries: [{ entryId: 'e', nodeId: 'r', js: 'x()', enabled: true }],
};

describe('parseHostToTwinMessage', () => {
  it('accepts a patch and a viewport', () => {
    expect(
      parseHostToTwinMessage({ type: 'crystal:patch', patch: twinPatch }),
    ).toEqual({ type: 'crystal:patch', patch: twinPatch });
    expect(
      parseHostToTwinMessage({
        type: 'crystal:viewport',
        width: 393,
        height: 852,
      }),
    ).toEqual({ type: 'crystal:viewport', width: 393, height: 852 });
  });

  it('accepts a patch without a model and limits exactly at the caps', () => {
    expect(
      parseHostToTwinMessage({
        type: 'crystal:patch',
        patch: { ...twinPatch, model: null },
      }),
    ).toEqual({ type: 'crystal:patch', patch: { ...twinPatch, model: null } });
    expect(
      parseHostToTwinMessage({
        type: 'crystal:viewport',
        width: MAX_TWIN_VIEWPORT,
        height: 0.5,
      }),
    ).not.toBeNull();
  });

  it('returns a fresh message without unknown fields', () => {
    const data = {
      type: 'crystal:viewport',
      width: 10,
      height: 10,
      extra: 1,
    };
    const parsed = parseHostToTwinMessage(data);
    expect(parsed).toEqual({ type: 'crystal:viewport', width: 10, height: 10 });
    expect(parsed).not.toBe(data);
  });

  it('rejects malformed patches and viewports and unsupported host messages', () => {
    const invalid = [
      { type: 'crystal:viewport', width: 0, height: 10 },
      { type: 'crystal:viewport', width: 16_385, height: 10 },
      { type: 'crystal:viewport', width: Number.NaN, height: 10 },
      { type: 'crystal:viewport', width: 10, height: Infinity },
      { type: 'crystal:viewport', width: '10', height: 10 },
      { type: 'crystal:patch', patch: { ...twinPatch, lookCss: 1 } },
      {
        type: 'crystal:patch',
        patch: {
          ...twinPatch,
          entries: [{ entryId: 'e', nodeId: 'n', js: 'x' }],
        },
      },
      {
        type: 'crystal:patch',
        patch: {
          ...twinPatch,
          entries: [{ entryId: '', nodeId: 'n', js: 'x', enabled: true }],
        },
      },
      { type: 'crystal:patch', patch: { ...twinPatch, entries: {} } },
      {
        type: 'crystal:patch',
        patch: {
          ...twinPatch,
          model: { roots: ['r'], width: 1, height: 1, nodes: [{ key: 'r' }] },
        },
      },
      { type: 'crystal:patch', patch: { ...twinPatch, model: undefined } },
      { type: 'crystal:patch' },
      { type: 'crystal:ready' },
      null,
      'crystal:patch',
    ];
    expect(invalid.map(parseHostToTwinMessage)).toEqual(
      invalid.map(() => null),
    );
  });

  it('rejects a patch string past the cap', () => {
    expect(
      parseHostToTwinMessage({
        type: 'crystal:patch',
        patch: { ...twinPatch, bodyHtml: 'x'.repeat(MAX_TWIN_PATCH_CHARS + 1) },
      }),
    ).toBeNull();
  });

  it('returns null instead of throwing on hostile getters', () => {
    expect(
      parseHostToTwinMessage({
        type: 'crystal:patch',
        get patch() {
          throw new Error('x');
        },
      }),
    ).toBeNull();
  });
});

describe('parseResponsiveDocument', () => {
  it('returns the model itself when it is solvable', () => {
    expect(parseResponsiveDocument(model)).toBe(model);
  });

  it('rejects malformed responsive documents', () => {
    const invalid = [
      { ...model, width: Infinity },
      { ...model, roots: [1] },
      { ...model, nodes: [{ ...model.nodes[0], affine: { a: 1 } }] },
      {
        ...model,
        nodes: [
          {
            ...model.nodes[0],
            source: { ...model.nodes[0]!.source, rotation: Number.NaN },
          },
        ],
      },
      { ...model, nodes: [{ ...model.nodes[0], constrainsChildren: 'yes' }] },
      { ...model, nodes: [{ ...model.nodes[0], flex: 1 }] },
      [],
    ];
    expect(invalid.map(parseResponsiveDocument)).toEqual(
      invalid.map(() => null),
    );
  });
});

describe('inspect messages', () => {
  const quad = {
    key: '["i1",3]',
    nodeId: 'src-7',
    quad: [0, 0, 10, 0, 10, 5, 0, 5],
  };

  it('parses the twin modifier and inspect geometry', () => {
    expect(
      parseTwinToHostMessage({ type: 'crystal:modifier', primary: true }),
    ).toEqual({ type: 'crystal:modifier', primary: true });
    expect(
      parseTwinToHostMessage({
        type: 'crystal:inspect-geometry',
        hover: quad,
        selection: [quad, { ...quad, key: 'n1', nodeId: 'n1' }],
      }),
    ).toEqual({
      type: 'crystal:inspect-geometry',
      hover: quad,
      selection: [quad, { ...quad, key: 'n1', nodeId: 'n1' }],
    });
    expect(
      parseTwinToHostMessage({
        type: 'crystal:inspect-geometry',
        hover: null,
        selection: [],
      }),
    ).toEqual({ type: 'crystal:inspect-geometry', hover: null, selection: [] });
  });

  it('rejects malformed twin modifier and inspection reports', () => {
    const invalid = [
      { type: 'crystal:modifier' },
      { type: 'crystal:modifier', primary: 1 },
      { type: 'crystal:inspect-geometry', hover: null },
      { type: 'crystal:inspect-geometry', selection: [] },
      { type: 'crystal:inspect-geometry', hover: undefined, selection: [] },
      { type: 'crystal:inspect-geometry', hover: null, selection: {} },
      {
        type: 'crystal:inspect-geometry',
        hover: { ...quad, quad: [0, 0, 1, 0, 1, 1, 0] },
        selection: [],
      },
      {
        type: 'crystal:inspect-geometry',
        hover: { ...quad, quad: [0, 0, 1, 0, 1, 1, 0, Number.NaN] },
        selection: [],
      },
      {
        type: 'crystal:inspect-geometry',
        hover: { ...quad, quad: [0, 0, 1, 0, 1, 1, 0, 2_000_000] },
        selection: [],
      },
      {
        type: 'crystal:inspect-geometry',
        hover: { ...quad, key: '' },
        selection: [],
      },
      {
        type: 'crystal:inspect-geometry',
        hover: { ...quad, key: 'k'.repeat(513) },
        selection: [],
      },
      {
        type: 'crystal:inspect-geometry',
        hover: null,
        selection: Array.from({ length: 257 }, () => quad),
      },
    ];
    expect(invalid.map(parseTwinToHostMessage)).toEqual(
      invalid.map(() => null),
    );
  });

  it('accepts selection at the cap', () => {
    expect(
      parseTwinToHostMessage({
        type: 'crystal:inspect-geometry',
        hover: null,
        selection: Array.from(
          { length: TWIN_MESSAGE_LIMITS.inspect },
          () => quad,
        ),
      }),
    ).not.toBeNull();
  });

  it('parses the host inspect request', () => {
    expect(
      parseHostToTwinMessage({
        type: 'crystal:inspect',
        on: true,
        keys: ['n1', '["i1",3]'],
        extra: 1,
      }),
    ).toEqual({ type: 'crystal:inspect', on: true, keys: ['n1', '["i1",3]'] });
    expect(
      parseHostToTwinMessage({ type: 'crystal:inspect', on: false, keys: [] }),
    ).toEqual({ type: 'crystal:inspect', on: false, keys: [] });
  });

  it('rejects malformed host inspection requests', () => {
    const invalid = [
      { type: 'crystal:inspect', on: true },
      { type: 'crystal:inspect', on: 'yes', keys: [] },
      { type: 'crystal:inspect', on: true, keys: [''] },
      { type: 'crystal:inspect', on: true, keys: [7] },
      { type: 'crystal:inspect', on: true, keys: ['k'.repeat(513)] },
      {
        type: 'crystal:inspect',
        on: true,
        keys: Array.from({ length: 257 }, (_, i) => `n${i}`),
      },
    ];
    expect(invalid.map(parseHostToTwinMessage)).toEqual(
      invalid.map(() => null),
    );
  });
});

describe('pan messages', () => {
  it('parses the pan hold and a pan step, keeping only known fields', () => {
    expect(
      parseTwinToHostMessage({
        type: 'crystal:pan-hold',
        held: true,
        extra: 1,
      }),
    ).toEqual({ type: 'crystal:pan-hold', held: true });
    expect(
      parseTwinToHostMessage({ type: 'crystal:pan', dx: -4.5, dy: 12 }),
    ).toEqual({ type: 'crystal:pan', dx: -4.5, dy: 12 });
  });

  it('rejects malformed pan holds and steps', () => {
    const invalid = [
      { type: 'crystal:pan-hold' },
      { type: 'crystal:pan-hold', held: 'yes' },
      { type: 'crystal:pan', dx: 1 },
      { type: 'crystal:pan', dx: Number.NaN, dy: 0 },
      { type: 'crystal:pan', dx: 0, dy: 2_000_000 },
    ];
    expect(invalid.map(parseTwinToHostMessage)).toEqual(
      invalid.map(() => null),
    );
  });
});
