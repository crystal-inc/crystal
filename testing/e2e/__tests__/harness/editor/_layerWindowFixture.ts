import assert from 'node:assert/strict';
import vm from 'node:vm';
import { _setGlobal } from '@wdio/globals';
import { NATIVE_PAGE_RUNTIME_SCRIPT } from '../../../services/nativeRuntime/pageRuntime.ts';
import {
  parseLayerWindowResult,
  type LayerWindowRequest,
} from '../../../services/nativeRuntime/layerWindow.ts';
import { noopInput } from '../core/input/_fakeInput.ts';
import {
  WEB_CHROMIUM_PROFILE,
  type AutomationProfile,
} from '../../../harness/core/runtime/automationProfile.ts';
import type { Rect } from '../../../harness/core/input/input.ts';

export interface UiRow {
  name: string;
  level: number;
  expanded?: boolean;
  selected?: boolean;
  children?: UiRow[];
}
export const uiRow = (name: string, level = 1, expanded?: boolean): UiRow => ({
  name,
  level,
  expanded,
});
export const uiRoots = (count: number): UiRow[] =>
  Array.from({ length: count }, (_, i) => uiRow(`Root ${i + 1}`));

/** Only public DOM metadata/rects and a corresponding native AX fixture. */
export function layerWindowFixture(
  initial: UiRow[],
  {
    height = 120,
    overscan = 16,
    rowWidth = 200,
    profile = WEB_CHROMIUM_PROFILE,
  } = {} as {
    height?: number;
    overscan?: number;
    rowWidth?: number;
    profile?: Readonly<AutomationProfile>;
  },
) {
  const state = {
    rows: initial.map((r) => ({ ...r })),
    top: 0,
    mountedTop: null as number | null,
    left: 0,
    height,
    generation: 0,
    reverseAx: false,
    extraAx: false,
    swallowClicks: 0,
    decoyReads: 0,
  };
  const clicks: string[] = [];
  const expanded: string[] = [];
  const physicalClicks: { x: number; y: number }[] = [];
  const drags: { source: Rect; delta: { x: number; y: number } }[] = [];
  const transports: string[] = [];
  const observations = { trees: 0 };
  const identities = new Map<string, { index: number; generation: number }>();
  let serial = 0;
  const native = profile.id === 'macos-mac2';
  const rect = (index: number, nativeCoordinates = false) => {
    const x = (nativeCoordinates ? 600 : 10) - state.left;
    const y = (nativeCoordinates ? 500 : 100) + index * 30 - state.top;
    return {
      x,
      y,
      left: x,
      top: y,
      width: rowWidth,
      height: 28,
      right: x + rowWidth,
      bottom: y + 28,
    };
  };
  const domRow = (index: number) => ({
    getBoundingClientRect: () => rect(index),
    getAttribute(name: string) {
      const row = state.rows[index]!;
      return (
        (
          {
            'aria-label': row.name,
            'aria-level': String(row.level),
            'aria-posinset': String(index + 1),
            'aria-setsize': String(state.rows.length),
            'aria-selected': String(row.selected ?? false),
            'aria-expanded':
              row.expanded === undefined ? null : String(row.expanded),
          } as Record<string, string | null>
        )[name] ?? null
      );
    },
    querySelector(selector: string) {
      // LayersRow has two direct spans: icon/name, then visibility/disclosure.
      // The broad descendant selector reaches the name first, not the chevron.
      const name = selector === ':scope > span > span:last-child';
      const disclosure =
        selector === ':scope > span:last-child > span:last-child';
      assert.ok(
        name || disclosure,
        `Unsupported fixture row selector: ${selector}`,
      );
      return {
        getBoundingClientRect: () => {
          const r = rect(index);
          const left = name ? r.left + 24 : r.right - 28;
          const top = name ? r.top : r.top + 6;
          const width = name ? 100 : 16;
          const height = name ? 28 : 16;
          return {
            left,
            top,
            width,
            height,
            right: left + width,
            bottom: top + height,
          };
        },
      };
    },
  });
  const mountedIndexes = () => {
    const mountedTop = state.mountedTop ?? state.top;
    const first = Math.max(0, Math.floor(mountedTop / 30) - overscan);
    const end = Math.min(
      state.rows.length,
      Math.ceil((mountedTop + state.height) / 30) + overscan,
    );
    return Array.from({ length: end - first }, (_, i) => first + i);
  };
  const tree = {
    get scrollTop() {
      return state.top;
    },
    get scrollLeft() {
      return state.left;
    },
    get scrollWidth() {
      return Math.max(200, rowWidth);
    },
    get clientHeight() {
      return state.height;
    },
    get clientWidth() {
      return 200;
    },
    clientTop: 0,
    clientLeft: 0,
    get scrollHeight() {
      return Math.max(state.height, state.rows.length * 30);
    },
    getAttribute: (name: string) =>
      name === 'aria-label' ? 'Main layers' : null,
    getBoundingClientRect: () => ({
      x: 10,
      y: 100,
      left: 10,
      top: 100,
      right: 210,
      bottom: 100 + state.height,
      width: 200,
      height: state.height,
    }),
    querySelectorAll: () => mountedIndexes().map(domRow),
    scrollTo({
      top = state.top,
      left = state.left,
    }: {
      top?: number;
      left?: number;
    }) {
      state.top = Math.min(Math.max(top, 0), tree.scrollHeight - state.height);
      state.left = Math.min(
        Math.max(left, 0),
        tree.scrollWidth - tree.clientWidth,
      );
      state.generation++;
    },
  };
  const decoyTree = (name: string) => ({
    getAttribute: () => name,
    querySelectorAll() {
      state.decoyReads++;
      throw new Error(
        'Layers reader entered another tree with matching layer names',
      );
    },
  });
  const executeRuntime = vm.runInNewContext(
    `(function(){${NATIVE_PAGE_RUNTIME_SCRIPT}})`,
    {
      document: {
        querySelectorAll: () => [
          decoyTree('Canvas scene'),
          tree,
          decoyTree('Side layers'),
        ],
      },
    },
  ) as (operation: string, request: LayerWindowRequest) => unknown;
  const operation = (request: LayerWindowRequest) =>
    parseLayerWindowResult(executeRuntime('layer-window', request));
  const read = () =>
    operation({ treeName: 'Main layers', scrollTop: null, alignPosition: null })
      .window;
  const element = (index: number): WebdriverIO.Element => {
    const id = `row-${index}-${++serial}`;
    identities.set(id, { index, generation: state.generation });
    return {
      elementId: id,
      async getAttribute(name: string) {
        if (name === 'title') return state.rows[index]!.name;
        return domRow(index).getAttribute(name);
      },
      async execute(callback: (row: ReturnType<typeof domRow>) => unknown) {
        assert.equal(
          identities.get(id)?.generation,
          state.generation,
          'stale row handle',
        );
        return callback(domRow(index));
      },
    } as unknown as WebdriverIO.Element;
  };
  const treeControl = {
    elementId: 'main-layers',
    async execute(callback: (node: typeof tree) => unknown) {
      return callback(tree);
    },
    async $$(selector: string) {
      if (selector.includes('XCUIElementTypeGroup')) {
        // Mac2 predicates expose integer elementType, never an iOS `type` name.
        // Use a descendant class query so the named tree root is not a row.
        if (/\btype\s*==/.test(selector))
          throw new Error(
            "The attribute 'type' is unknown; valid: elementType",
          );
        assert.equal(
          selector,
          '-ios class chain:**/XCUIElementTypeGroup[`title != ""`]',
          'AX row lookup must exclude the named tree itself',
        );
        let indexes = mountedIndexes();
        if (state.reverseAx) indexes.reverse();
        if (state.extraAx && indexes.length)
          indexes = [...indexes, indexes[0]!];
        return indexes.map(element);
      }
      const match = /aria-posinset="(\d+)"/.exec(selector);
      return match ? [element(Number(match[1]) - 1)] : [];
    },
  };
  const driver = {
    async execute(
      script: string,
      operationName: string,
      request: LayerWindowRequest,
    ) {
      assert.equal(script, NATIVE_PAGE_RUNTIME_SCRIPT);
      assert.equal(operationName, 'layer-window');
      transports.push('execute');
      return operation(request);
    },
    async crystalLayerWindow(request: LayerWindowRequest) {
      transports.push('native-command');
      return operation(request);
    },
    async $$(selector: string) {
      if (selector.includes('Main layers')) observations.trees++;
      return selector.includes('Main layers') ? [treeControl] : [];
    },
    async getElementRect(id: string) {
      if (id === 'main-layers')
        return { x: 600, y: 500, width: 200, height: state.height };
      const identity = identities.get(id)!;
      assert.equal(identity.generation, state.generation, 'stale AX handle');
      return rect(identity.index, true);
    },
    async waitUntil(
      condition: () => Promise<boolean>,
      options: { timeoutMsg?: string } = {},
    ) {
      for (let i = 0; i < 4; i++) if (await condition()) return true;
      throw new Error(
        options.timeoutMsg ?? 'Fixture observable wait did not settle',
      );
    },
  };
  const input = noopInput();
  // The Layers panel row: a plain click selects the row alone, Cmd/Ctrl
  // toggles it in or out of the selection.
  const selectIndex = (index: number, toggle: boolean) => {
    const item = state.rows[index]!;
    clicks.push(item.name);
    if (state.swallowClicks > 0) {
      state.swallowClicks--;
      return;
    }
    if (toggle) {
      item.selected = !item.selected;
      return;
    }
    state.rows.forEach((r) => {
      r.selected = false;
    });
    item.selected = true;
  };
  input.clickControl = async (control, options) => {
    const identity = identities.get(control.elementId)!;
    assert.equal(
      identity.generation,
      state.generation,
      'click received stale handle',
    );
    selectIndex(
      identity.index,
      options?.whileHolding?.includes('Meta') ?? false,
    );
  };
  input.clickBounds = async (bounds, options) => {
    const at = options?.at ?? { x: 0.5, y: 0.5 };
    const point = {
      x: bounds.x + bounds.width * at.x,
      y: bounds.y + bounds.height * at.y,
    };
    const left = native ? 600 : 10;
    const top = native ? 500 : 100;
    assert.ok(
      point.x >= left && point.x < left + 200,
      'physical input is within its own named horizontal viewport',
    );
    assert.ok(
      point.y >= top && point.y < top + state.height,
      'physical input is within its own named vertical viewport',
    );
    physicalClicks.push(point);
    const index = state.rows.findIndex(
      (_, i) => rect(i, native).y === bounds.y,
    );
    assert.ok(index >= 0, 'physical input maps a fresh row');
    if (!options?.at) {
      selectIndex(index, options?.whileHolding?.includes('Meta') ?? false);
      return;
    }
    assert.ok(at.x > 0.8, 'uses the real far-edge disclosure');
    const item = state.rows[index]!;
    assert.equal(item.expanded, false);
    item.expanded = true;
    expanded.push(item.name);
    state.rows.splice(index + 1, 0, ...(item.children ?? []));
    state.generation++;
  };
  input.dragBoundsBy = async (source, delta) => {
    drags.push({ source, delta });
  };
  _setGlobal('browser', driver, false);
  return {
    state,
    input,
    read,
    operation,
    driver,
    clicks,
    expanded,
    physicalClicks,
    drags,
    transports,
    observations,
    adapter: {
      readWindow: async () => read(),
      scrollTo: async (offset: number) => {
        operation({
          treeName: 'Main layers',
          scrollTop: offset,
          alignPosition: null,
        });
      },
    },
  };
}
