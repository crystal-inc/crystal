import { browser } from '@wdio/globals';
import { NATIVE_PAGE_RUNTIME_SCRIPT } from '../../services/nativeRuntime/pageRuntime.ts';
import {
  parseLayerWindowRequest,
  parseLayerWindowResult,
  type LayerWindow,
  type LayerWindowRequest,
  type LayerWindowRow,
} from '../../services/nativeRuntime/layerWindow.ts';
import { requireNativeRuntimeCommand } from '../../services/nativeRuntime/runtimeCommands.ts';
import { accessibilityAdapterKey } from '../core/runtime/adapters.ts';
import type { E2ETarget } from '../core/runtime/target.ts';
import type { AutomationProfile } from '../core/runtime/automationProfile.ts';
import {
  accessibleElementBounds,
  findAllElements,
  readAccessibleName,
  isRetryableElementLookupError,
  waitForUniqueByAccessibleName,
} from '../core/accessibility/element.ts';
import {
  observedValue,
  retryableObservation,
  waitUntilValue,
} from '../core/wait.ts';
import { MAIN_LAYERS_ACCESSIBLE_NAME } from './inspector.ts';
import {
  resolveLayerPath,
  type LayerPathResolution,
  type LayerWindowAdapter,
} from './layerPath.ts';
import type { Rect } from '../core/input/input.ts';

export interface LayerViewport extends LayerWindowAdapter {
  scrollTo(offset: number): Promise<LayerWindow>;
  align(position: number): Promise<LayerWindow>;
  control(result: LayerPathResolution): Promise<WebdriverIO.Element>;
  geometry(
    result: LayerPathResolution,
  ): Promise<Readonly<{ bounds: Rect; port: Rect; visible: Rect }>>;
}

export function createLayerViewport(
  target: Readonly<E2ETarget>,
  profile: Readonly<AutomationProfile>,
): LayerViewport {
  const operation = async (
    scrollTop: number | null,
    alignPosition: number | null,
  ): Promise<LayerWindow> => {
    const request: LayerWindowRequest = parseLayerWindowRequest({
      treeName: MAIN_LAYERS_ACCESSIBLE_NAME,
      scrollTop,
      alignPosition,
    });
    let value: unknown;
    if (profile.id === 'web-chromium' || profile.id === 'macos-embedded') {
      value = await browser.execute(
        NATIVE_PAGE_RUNTIME_SCRIPT,
        'layer-window',
        request,
      );
    } else if (profile.id === 'macos-mac2') {
      requireNativeRuntimeCommand(browser, 'crystalLayerWindow');
      value = await browser.crystalLayerWindow(request);
    } else {
      throw new Error(
        `Named layer-window transport is unavailable for ${profile.id}`,
      );
    }
    const result = parseLayerWindowResult(value);
    if (result.treeName !== request.treeName)
      throw new Error('Layer window changed tree identity');
    return result.window;
  };
  const assertCurrentPath = async (
    result: LayerPathResolution,
    window: LayerWindow,
  ) => {
    const names: (string | undefined)[] = [];
    for (const row of window.rows) {
      names.length = row.level;
      names[row.level - 1] = row.name;
      if (row.position !== result.row.position) continue;
      const path = Array.from(names);
      if (path.every((name) => name !== undefined)) {
        if (
          path.length !== result.path.length ||
          path.some((name, i) => name !== result.path[i])
        )
          throw new Error('Layer ancestry changed after path resolution');
        return;
      }
      break;
    }
    // An ancestor may be outside the mounted viewport. Re-scan its public path,
    // then restore this action's window; never retain offscreen element handles.
    // This path names the returned row itself, even when it was a collapsed
    // prefix of the original deeper request, so revalidation must find that row.
    const fresh = await resolveLayerPath(viewport, result.path);
    if (
      fresh.kind !== 'found' ||
      fresh.row.position !== result.row.position ||
      fresh.row.name !== result.row.name ||
      fresh.row.level !== result.row.level ||
      fresh.row.setSize !== result.row.setSize ||
      fresh.row.expanded !== result.row.expanded
    )
      throw new Error('Layer path changed after resolution');
    const restored = await viewport.scrollTo(window.scrollTop);
    if (!sameLayerWindow(window, restored))
      throw new Error('Layer window changed while revalidating its ancestry');
  };
  const materialized = (window: LayerWindow) =>
    window.rows.length > 0 || window.scrollHeight === window.clientHeight;
  const settled = (window: LayerWindow): Promise<LayerWindow> =>
    materialized(window) ? Promise.resolve(window) : viewport.readWindow();
  const beginning = (window: LayerWindow) =>
    window.scrollTop === 0 &&
    (window.rows[0]?.position === 1 ||
      (window.rows.length === 0 &&
        window.scrollHeight === window.clientHeight));
  // One call owns mapping and any physical geometry, with fresh window guards.
  const observeControl = async <Value>(
    result: LayerPathResolution,
    observe: (
      control: WebdriverIO.Element,
      tree: WebdriverIO.Element,
      observedPort: Rect | undefined,
    ) => Promise<Value>,
  ): Promise<Value> => {
    return waitUntilValue(
      async () => {
        try {
          const before = await viewport.readWindow();
          if (before.rows[0]?.setSize !== result.row.setSize)
            throw new Error('Layer tree size changed after path resolution');
          const index = before.rows.findIndex(
            (row) =>
              row.position === result.row.position &&
              row.name === result.row.name &&
              row.level === result.row.level,
          );
          if (index < 0)
            return retryableObservation(
              new Error('Resolved layer left its visible window'),
            );
          await assertCurrentPath(result, before);
          const tree = await waitForUniqueByAccessibleName(
            target,
            profile,
            MAIN_LAYERS_ACCESSIBLE_NAME,
          );
          let controls: readonly WebdriverIO.Element[];
          let observedPort: Rect | undefined;
          if (accessibilityAdapterKey(target, profile) === 'web-aria') {
            controls = await findAllElements<WebdriverIO.Element>(
              tree,
              `[role="treeitem"][aria-posinset="${result.row.position}"]`,
            );
            if (controls.length !== 1)
              return retryableObservation(
                new Error('Layer ordinal is not uniquely mounted'),
              );
          } else {
            // AX has no DOM ordinal. Compare one fresh, scoped, fully visible
            // ordered row sequence, then map by ordinal's index in THAT window.
            // Geometry is used only for AX's own clipping, never DOM/AX distance.
            const port = await accessibleElementBounds(target, profile, tree);
            observedPort = port;
            // A complete public tree has no offscreen ordinal to confuse with
            // a repeated name. AX may include descendant overflow in a row's
            // bounds (observed: last 28px DOM row exposes a 32px AX group).
            // Keep intersecting groups only in this fully witnessed case; a
            // scrollable/partial window retains strict full containment.
            const completeTree =
              before.scrollTop === 0 &&
              before.scrollHeight === before.clientHeight &&
              before.rows.every(
                (row, i) =>
                  row.position === i + 1 && row.setSize === before.rows.length,
              );
            const groups = await findAllElements<WebdriverIO.Element>(
              tree,
              '-ios class chain:**/XCUIElementTypeGroup[`title != ""`]',
            );
            const visible: {
              control: WebdriverIO.Element;
              name: string;
              y: number;
            }[] = [];
            for (const group of groups) {
              const rect = await accessibleElementBounds(
                target,
                profile,
                group,
              );
              if (
                rect.height <= 0 ||
                rect.width <= 0 ||
                (completeTree
                  ? rect.y + rect.height <= port.y ||
                    rect.y >= port.y + port.height
                  : rect.y < port.y ||
                    rect.y + rect.height > port.y + port.height) ||
                rect.x + rect.width <= port.x ||
                rect.x >= port.x + port.width
              )
                continue;
              visible.push({
                control: group,
                name: await readAccessibleName(target, profile, group),
                y: rect.y,
              });
            }
            visible.sort((a, b) => a.y - b.y);
            if (
              visible.length !== before.rows.length ||
              visible.some(
                (entry, i) =>
                  entry.name !== before.rows[i]?.name ||
                  (i > 0 && entry.y === visible[i - 1]?.y),
              )
            )
              return retryableObservation(
                new Error(
                  'Scoped AX row sequence does not match visible Layers window',
                ),
              );
            controls = [visible[index]!.control];
          }
          const value = await observe(controls[0]!, tree, observedPort);
          const after = await viewport.readWindow();
          if (!sameLayerWindow(before, after))
            return retryableObservation(
              new Error('Layer window changed while mapping its control'),
            );
          return observedValue(value);
        } catch (error: unknown) {
          if (isRetryableElementLookupError(error))
            return retryableObservation(error);
          throw error;
        }
      },
      () => true,
      {
        description: `fresh visible Layers control ${JSON.stringify(result.path)}`,
      },
    );
  };
  const viewport: LayerViewport = {
    readWindow: () =>
      waitUntilValue(
        async () => {
          try {
            return observedValue(await operation(null, null));
          } catch (error: unknown) {
            if (
              error instanceof Error &&
              error.message.includes('Expected exactly one named layer tree')
            )
              return retryableObservation(error);
            throw error;
          }
        },
        materialized,
        {
          description: 'materialized visible Main layers window',
          timeout: 5000,
          interval: 50,
        },
      ),
    async scrollTo(offset) {
      const window = await settled(await operation(offset, null));
      if (offset !== 0 || beginning(window)) return window;
      // scrollTop changes before the browser delivers the scroll event that
      // updates React's virtualized range. A nonempty old overscan window is
      // materialized, but cannot establish the beginning of the public tree.
      return waitUntilValue(
        async () => observedValue(await viewport.readWindow()),
        beginning,
        {
          description: 'first visible Main layers row after scrolling to zero',
          timeout: 5000,
          interval: 50,
        },
      );
    },
    async align(position) {
      return settled(await operation(null, position));
    },
    geometry(result) {
      return observeControl(result, async (control, tree, observedPort) => {
        const [bounds, port] = await Promise.all([
          accessibleElementBounds(target, profile, control),
          observedPort ?? accessibleElementBounds(target, profile, tree),
        ]);
        const x = Math.max(bounds.x, port.x),
          y = Math.max(bounds.y, port.y);
        const right = Math.min(bounds.x + bounds.width, port.x + port.width);
        const bottom = Math.min(bounds.y + bounds.height, port.y + port.height);
        if (right <= x || bottom <= y)
          throw new Error(
            'Layer control is outside its named visible viewport',
          );
        return {
          bounds,
          port,
          visible: { x, y, width: right - x, height: bottom - y },
        };
      });
    },
    control(result) {
      return observeControl(result, async (control) => control);
    },
  };
  return viewport;
}

export function sameLayerWindow(a: LayerWindow, b: LayerWindow): boolean {
  return (
    a.scrollTop === b.scrollTop &&
    a.clientHeight === b.clientHeight &&
    a.scrollHeight === b.scrollHeight &&
    a.rows.length === b.rows.length &&
    a.rows.every((row, i) => {
      const other: LayerWindowRow | undefined = b.rows[i];
      return (
        other &&
        row.name === other.name &&
        row.level === other.level &&
        row.position === other.position &&
        row.setSize === other.setSize &&
        row.expanded === other.expanded
      );
    })
  );
}
