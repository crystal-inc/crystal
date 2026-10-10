import { browser } from '@wdio/globals';

import {
  accessibleElementBounds,
  findAllByAccessibleName,
  isRetryableElementLookupError,
  readElementSelected,
  waitForUniqueByAccessibleName,
} from '../core/accessibility/element.ts';
import type { Input } from '../core/input/input.ts';
import {
  accessibilityAdapterKey,
  inputAdapterKey,
  type InputAdapterKey,
} from '../core/runtime/adapters.ts';
import {
  inspectorScrollContainer,
  MAIN_LAYERS_ACCESSIBLE_NAME,
  sidebarScrollContainer,
} from './inspector.ts';
import type { AutomationProfile } from '../core/runtime/automationProfile.ts';
import type { E2ETarget } from '../core/runtime/target.ts';
import {
  observedValue,
  retryableObservation,
  waitUntilValue,
} from '../core/wait.ts';
import { createPropertyControl } from './properties.ts';
import { waitForSelectedNames } from './selection.ts';

export type LayerPath = readonly [string, ...string[]];
export type LayerDropPlacement = 'before' | 'inside' | 'after';

const LAYER_EXPANSION_ACTIVATION = {
  'web-bidi': 'focused-keyboard',
  'macos-native-pointer': 'focused-keyboard',
  'macos-w3c': 'focused-keyboard',
  'appium-touch': 'visible-chevron',
} as const satisfies Record<
  InputAdapterKey,
  'focused-keyboard' | 'visible-chevron'
>;

async function actionableLayerRows(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  root: WebdriverIO.Element,
  name: string,
  level: number,
  parentRow?: WebdriverIO.Element,
): Promise<readonly WebdriverIO.Element[]> {
  const matches = await findAllByAccessibleName(
    target,
    automationProfile,
    name,
    root,
  );
  const adapter = accessibilityAdapterKey(target, automationProfile);
  // Read one row at a time. A WebDriver session owns a REQUEST QUEUE and runs
  // one command at a time (W3C WebDriver §8 and the §15.6 note), and WebKit's
  // remote end does not implement it — https://bugs.webkit.org/show_bug.cgi?id=323444,
  // open, whose sibling 323447 describes pending callbacks being "silently
  // replaced on the HashMap". Measured on this suite, two concurrent element
  // lookups came back CROSSED: one element's reference answered with another's
  // name and box. Fanning `getAttribute` / `getLocation` across N rows of one
  // session is that same shape, and a crossed row here picks the wrong layer.
  // The cost is N round-trips over a handful of rows; the alternative is a
  // lookup that is merely usually right.
  const actionable: WebdriverIO.Element[] = [];
  if (adapter === 'web-aria') {
    for (const match of matches) {
      const role = await match.getAttribute('role');
      const candidateLevel = await match.getAttribute('aria-level');
      if (role === 'treeitem' && candidateLevel === String(level)) {
        actionable.push(match);
      }
    }
  } else {
    actionable.push(...matches);
  }
  if (actionable.length > 0 && parentRow !== undefined) {
    const parentY = await parentRow.getLocation('y');
    let subtreeEndY = Number.POSITIVE_INFINITY;
    if (adapter === 'web-aria') {
      const rows = await root.$$('[role="treeitem"]');
      const parentLevel = level - 1;
      for (const row of rows) {
        const candidateLevel = Number(await row.getAttribute('aria-level'));
        const y = await row.getLocation('y');
        if (y > parentY && candidateLevel <= parentLevel) {
          subtreeEndY = Math.min(subtreeEndY, y);
        }
      }
    }
    const positions: { match: WebdriverIO.Element; y: number }[] = [];
    for (const match of actionable) {
      positions.push({ match, y: await match.getLocation('y') });
    }
    const following = positions
      .filter(({ y }) => y > parentY && y < subtreeEndY)
      .sort((left, right) => left.y - right.y);
    const closest = following[0];
    if (closest !== undefined && following[1]?.y !== closest.y) {
      return [closest.match];
    }
    return [];
  }
  return actionable;
}

async function waitForUniqueActionableLayerRow(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  name: string,
  level: number,
  parentRow?: WebdriverIO.Element,
): Promise<WebdriverIO.Element> {
  return waitUntilValue(
    async () => {
      try {
        const layers = await waitForUniqueByAccessibleName(
          target,
          automationProfile,
          MAIN_LAYERS_ACCESSIBLE_NAME,
        );
        const rows = await actionableLayerRows(
          target,
          automationProfile,
          layers,
          name,
          level,
          parentRow,
        );
        if (rows.length > 1) {
          throw new Error(
            `Expected one actionable layer ${JSON.stringify(name)}, found ${rows.length}`,
          );
        }
        const row = rows[0];
        return row === undefined
          ? retryableObservation(
              new Error(`Layer ${JSON.stringify(name)} is not materialized`),
            )
          : observedValue(row);
      } catch (error: unknown) {
        if (isRetryableElementLookupError(error)) {
          return retryableObservation(error);
        }
        throw error;
      }
    },
    () => true,
    {
      description: `one actionable layer ${JSON.stringify(name)}`,
    },
  );
}

async function waitForSelectedLayer(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  name: string,
  level: number,
  parentRow: WebdriverIO.Element | undefined,
): Promise<void> {
  await waitUntilValue(
    async () => {
      try {
        const row = await waitForUniqueActionableLayerRow(
          target,
          automationProfile,
          name,
          level,
          parentRow,
        );
        return observedValue(
          await readElementSelected(target, automationProfile, row),
        );
      } catch (error: unknown) {
        if (isRetryableElementLookupError(error)) {
          return retryableObservation(error);
        }
        throw error;
      }
    },
    (selected) => selected,
    {
      description: `selected layer ${JSON.stringify(name)}`,
    },
  );
}

export async function waitForSelectedLayerName(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  expected: string,
): Promise<void> {
  if (accessibilityAdapterKey(target, automationProfile) === 'macos-xctest') {
    await waitForSelectedNames(target, automationProfile, [expected]);
    return;
  }
  await waitUntilValue(
    async () => {
      try {
        const rename = await waitForUniqueByAccessibleName(
          target,
          automationProfile,
          'Rename selected layer',
        );
        return observedValue((await rename.getText()).trim());
      } catch (error: unknown) {
        if (isRetryableElementLookupError(error)) {
          return retryableObservation(error);
        }
        throw error;
      }
    },
    (actual) => actual === expected,
    { description: `selected layer name ${JSON.stringify(expected)}` },
  );
}

async function isActionableLayerMaterialized(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  name: string,
  level: number,
  parentRow: WebdriverIO.Element,
): Promise<boolean> {
  const layers = await waitForUniqueByAccessibleName(
    target,
    automationProfile,
    MAIN_LAYERS_ACCESSIBLE_NAME,
  );
  const rows = await actionableLayerRows(
    target,
    automationProfile,
    layers,
    name,
    level,
    parentRow,
  );
  if (rows.length > 1) {
    throw new Error(
      `Expected at most one actionable layer ${JSON.stringify(name)}, found ${rows.length}`,
    );
  }
  return rows.length === 1;
}

async function expandLayerRow(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  input: Input,
  row: WebdriverIO.Element,
  childName: string,
  childLevel: number,
  parentLevel: number,
): Promise<void> {
  const activation =
    LAYER_EXPANSION_ACTIVATION[
      inputAdapterKey(target, automationProfile, 'pointer')
    ];
  if (
    await isActionableLayerMaterialized(
      target,
      automationProfile,
      childName,
      childLevel,
      row,
    )
  ) {
    return;
  }
  if (activation === 'focused-keyboard') {
    await input.keyboard.press('ArrowRight');
    await waitForUniqueActionableLayerRow(
      target,
      automationProfile,
      childName,
      childLevel,
      row,
    );
    return;
  }
  const bounds = await accessibleElementBounds(target, automationProfile, row);
  const chevronCenter = Math.min(
    ((parentLevel - 1) * 16 + 11) / bounds.width,
    0.5,
  );
  await input.clickBounds(bounds, {
    at: { x: chevronCenter, y: 0.5 },
  });
  await waitForUniqueActionableLayerRow(
    target,
    automationProfile,
    childName,
    childLevel,
    row,
  );
}

export function createLayerActions(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  input: Input,
): {
  selectLayerPath(path: LayerPath): Promise<void>;
  addLayerPathToSelection(path: LayerPath): Promise<void>;
  dragLayerPath(
    source: LayerPath,
    target: LayerPath,
    placement: LayerDropPlacement,
  ): Promise<void>;
  layerTreeOrder(paths: readonly LayerPath[]): Promise<readonly string[]>;
  renameSelectedLayer(name: string): Promise<void>;
} {
  const resolveMaterializedPath = async (
    path: LayerPath,
  ): Promise<WebdriverIO.Element> => {
    let parentRow: WebdriverIO.Element | undefined;
    for (const [index, name] of path.entries()) {
      if (name.trim().length === 0) {
        throw new Error('Layer accessible name cannot be empty');
      }
      parentRow = await waitForUniqueActionableLayerRow(
        target,
        automationProfile,
        name,
        index + 1,
        parentRow,
      );
    }
    if (!parentRow) throw new Error('Layer path cannot be empty');
    return parentRow;
  };

  const selectPath = async (path: LayerPath): Promise<WebdriverIO.Element> => {
    let parentRow: WebdriverIO.Element | undefined;
    for (const [index, name] of path.entries()) {
      if (name.trim().length === 0) {
        throw new Error('Layer accessible name cannot be empty');
      }
      let row = await waitForUniqueActionableLayerRow(
        target,
        automationProfile,
        name,
        index + 1,
        parentRow,
      );
      await input.clickControl(
        row,
        await sidebarScrollContainer(target, automationProfile),
      );
      let selectedAfterActivation =
        automationProfile.id === 'macos-mac2'
          ? await readElementSelected(target, automationProfile, row)
          : false;
      if (automationProfile.id === 'macos-embedded') {
        try {
          await browser.waitUntil(
            () => readElementSelected(target, automationProfile, row),
            { timeout: 500, interval: 50 },
          );
          selectedAfterActivation = true;
        } catch {
          // One bounded retry below handles WebKit acknowledging a native
          // pointer action without delivering the layer-row activation.
        }
      }
      if (
        (automationProfile.id === 'macos-mac2' ||
          automationProfile.id === 'macos-embedded') &&
        !selectedAfterActivation
      ) {
        row = await waitForUniqueActionableLayerRow(
          target,
          automationProfile,
          name,
          index + 1,
          parentRow,
        );
        await input.clickControl(
          row,
          await sidebarScrollContainer(target, automationProfile),
        );
      }
      await waitForSelectedLayer(
        target,
        automationProfile,
        name,
        index + 1,
        parentRow,
      );
      if (index < path.length - 1) {
        await expandLayerRow(
          target,
          automationProfile,
          input,
          row,
          path[index + 1]!,
          index + 2,
          index + 1,
        );
      }
      parentRow = row;
    }
    if (!parentRow) throw new Error('Layer path cannot be empty');
    return parentRow;
  };

  return {
    async selectLayerPath(path: LayerPath): Promise<void> {
      await selectPath(path);
    },
    async addLayerPathToSelection(path: LayerPath): Promise<void> {
      const row = await resolveMaterializedPath(path);
      // Scrolled into view first: a row below the fold would take the click
      // outside the window.
      await input.clickControl(row, {
        ...(await sidebarScrollContainer(target, automationProfile)),
        whileHolding: ['Shift'],
      });
      await waitForSelectedLayer(
        target,
        automationProfile,
        path[path.length - 1]!,
        path.length,
        undefined,
      );
    },
    async dragLayerPath(source, targetPath, placement): Promise<void> {
      await selectPath(targetPath);
      const sourceRow = await selectPath(source);
      const targetRow = await resolveMaterializedPath(targetPath);
      // WebKit's native driver has one in-flight command channel. Reading both
      // rows concurrently can cross the two responses and make a layer drag
      // target the wrong bounds, so keep these commands deliberately ordered.
      const targetBounds = await accessibleElementBounds(
        target,
        automationProfile,
        targetRow,
      );
      const sourceBounds = await accessibleElementBounds(
        target,
        automationProfile,
        sourceRow,
      );
      const targetY =
        targetBounds.y +
        targetBounds.height *
          (placement === 'before' ? 0.15 : placement === 'after' ? 0.85 : 0.5);
      await input.dragBoundsBy(sourceBounds, {
        x:
          targetBounds.x +
          targetBounds.width / 2 -
          (sourceBounds.x + sourceBounds.width / 2),
        y: targetY - (sourceBounds.y + sourceBounds.height / 2),
      });
    },
    async layerTreeOrder(paths): Promise<readonly string[]> {
      const rows = [] as { name: string; y: number }[];
      for (const path of paths) {
        const row = await resolveMaterializedPath(path);
        rows.push({
          name: path[path.length - 1]!,
          y: await row.getLocation('y'),
        });
      }
      return rows
        .sort((left, right) => left.y - right.y)
        .map(({ name }) => name);
    },
    async renameSelectedLayer(name: string): Promise<void> {
      if (name.trim().length === 0) {
        throw new Error('Layer name cannot be empty');
      }
      const rename = await waitForUniqueByAccessibleName(
        target,
        automationProfile,
        'Rename selected layer',
      );
      await input.clickControl(
        rename,
        await inspectorScrollContainer(target, automationProfile),
      );
      const controlName = 'Node name';
      await waitForUniqueByAccessibleName(
        target,
        automationProfile,
        controlName,
      );
      const layerName = await createPropertyControl(
        target,
        automationProfile,
        input,
        controlName,
      );
      await layerName.setValue(name);
      await waitForSelectedLayerName(target, automationProfile, name);
    },
  };
}
