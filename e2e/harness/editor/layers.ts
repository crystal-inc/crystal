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

export type LayerPath = readonly [string, ...string[]];

const LAYER_EXPANSION_ACTIVATION = {
  'web-bidi': 'focused-keyboard',
  'macos-native-pointer': 'visible-chevron',
  'macos-w3c': 'visible-chevron',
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
  if (
    adapter === 'macos-xctest' &&
    matches.length > 1 &&
    parentRow !== undefined
  ) {
    const parentY = await parentRow.getLocation('y');
    const positions = await Promise.all(
      matches.map(async (match) => ({
        match,
        y: await match.getLocation('y'),
      })),
    );
    const following = positions
      .filter(({ y }) => y > parentY)
      .sort((left, right) => left.y - right.y);
    const closest = following[0];
    if (closest !== undefined && following[1]?.y !== closest.y) {
      return [closest.match];
    }
    return [];
  }
  if (adapter !== 'web-aria') {
    return matches;
  }

  const semantics = await Promise.all(
    matches.map(async (match) => ({
      role: await match.getAttribute('role'),
      level: await match.getAttribute('aria-level'),
    })),
  );
  return matches.filter(
    (_, index) =>
      semantics[index]?.role === 'treeitem' &&
      semantics[index]?.level === String(level),
  );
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
          'Layer tree',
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
    'Layer tree',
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

async function waitForLayerExpanded(
  row: WebdriverIO.Element,
  name: string,
): Promise<void> {
  await waitUntilValue(
    async () => {
      try {
        return observedValue(await row.getAttribute('aria-expanded'));
      } catch (error: unknown) {
        if (isRetryableElementLookupError(error)) {
          return retryableObservation(error);
        }
        throw error;
      }
    },
    (expanded) => expanded === 'true',
    { description: `expanded layer ${JSON.stringify(name)}` },
  );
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
  if (activation === 'focused-keyboard') {
    await input.keyboard.press('ArrowRight');
    await waitForLayerExpanded(row, childName);
    return;
  }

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
  const bounds = await accessibleElementBounds(
    target,
    automationProfile,
    row,
  );
  const chevronCenter = Math.min(
    ((parentLevel - 1) * 16 + 11) / bounds.width,
    0.5,
  );
  await input.clickBounds(bounds, {
    at: { x: chevronCenter, y: 0.5 },
  });
  await waitForLayerExpanded(row, childName);
}

export function createLayerActions(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  input: Input,
): {
  selectLayerPath(path: LayerPath): Promise<void>;
  renameSelectedLayer(name: string): Promise<void>;
} {
  return {
    async selectLayerPath(path: LayerPath): Promise<void> {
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
        // A row below the fold has to be brought into the panel before it can
        // be reached, and the panel is the only thing that may be scrolled.
        await input.clickControl(
          row,
          await sidebarScrollContainer(target, automationProfile),
        );
        if (
          automationProfile.id === 'macos-mac2' &&
          !(await readElementSelected(target, automationProfile, row))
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
