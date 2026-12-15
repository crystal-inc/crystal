import { browser } from '@wdio/globals';
import {
  isRetryableElementLookupError,
  waitForUniqueByAccessibleName,
} from '../core/accessibility/element.ts';
import type { Input } from '../core/input/input.ts';
import { accessibilityAdapterKey } from '../core/runtime/adapters.ts';
import { inspectorScrollContainer } from './inspector.ts';
import type { AutomationProfile } from '../core/runtime/automationProfile.ts';
import type { E2ETarget } from '../core/runtime/target.ts';
import {
  observedValue,
  retryableObservation,
  waitUntilValue,
} from '../core/wait.ts';
import { createPropertyControl } from './properties.ts';
import { waitForSelectedNames } from './selection.ts';
import {
  ResolutionError,
  resolveLayerPaths,
  type LayerPathResolution,
} from './layerPath.ts';
import {
  createLayerViewport,
  sameLayerWindow,
  type LayerViewport,
} from './layerViewport.ts';

export type LayerPath = readonly [string, ...string[]];
export type LayerDropPlacement = 'before' | 'inside' | 'after';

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

/** Ancestor disclosure is a real pointer action, independent of selection. */
async function expandPrefix(
  viewport: LayerViewport,
  result: LayerPathResolution,
  input: Input,
): Promise<void> {
  await viewport.align(result.row.position);
  const geometry = await viewport.geometry(result);
  const current = await viewport.readWindow();
  const row = current.rows.find(
    (row) =>
      row.position === result.row.position &&
      row.name === result.row.name &&
      row.level === result.row.level,
  );
  if (!row || row.expanded !== false || !row.disclosure)
    throw new Error('Resolved layer has no visible collapsed disclosure');
  const { bounds, port } = geometry;
  const x = bounds.x + bounds.width * row.disclosure.x;
  const y = bounds.y + bounds.height * row.disclosure.y;
  if (
    x < port.x ||
    x >= port.x + port.width ||
    y < port.y ||
    y >= port.y + port.height
  )
    throw new Error('Layer disclosure is outside its named physical viewport');
  await input.clickBounds(bounds, { at: row.disclosure });
  await waitUntilValue(
    async () => {
      const window = await viewport.readWindow();
      const row = window.rows.find(
        (row) =>
          row.position === result.row.position && row.name === result.row.name,
      );
      return observedValue(row?.expanded === true);
    },
    (expanded) => expanded,
    { description: `expanded layer prefix ${JSON.stringify(result.path)}` },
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
  const viewport = createLayerViewport(target, automationProfile);
  const observePaths = (paths: readonly LayerPath[]) =>
    waitUntilValue(
      async () => {
        try {
          return observedValue(await resolveLayerPaths(viewport, paths));
        } catch (error: unknown) {
          if (error instanceof ResolutionError && error.code === 'NOT_FOUND')
            return retryableObservation(error);
          throw error;
        }
      },
      () => true,
      { description: `layer paths ${JSON.stringify(paths)}` },
    );
  const resolve = async (path: LayerPath): Promise<LayerPathResolution> => {
    for (let expansion = 0; expansion <= path.length; expansion++) {
      const result = (await observePaths([path]))[0]!;
      if (result.kind === 'found') return result;
      await expandPrefix(viewport, result, input);
    }
    throw new Error(
      `Layer path did not resolve after bounded ancestor expansion ${JSON.stringify(path)}`,
    );
  };
  const isSelected = async (result: LayerPathResolution): Promise<boolean> => {
    const window = await viewport.readWindow();
    return window.rows.some(
      (row) =>
        row.position === result.row.position &&
        row.name === result.row.name &&
        row.level === result.row.level &&
        row.selected,
    );
  };
  const selectPath = async (path: LayerPath): Promise<LayerPathResolution> => {
    const result = await resolve(path);
    const retryActivation =
      automationProfile.id === 'macos-mac2' ||
      automationProfile.id === 'macos-embedded';
    for (let attempt = 0; attempt < (retryActivation ? 2 : 1); attempt++) {
      const { visible } = await viewport.geometry(result);
      await input.clickBounds(visible);
      if (retryActivation && attempt === 0) {
        const timeoutMsg = 'Layer activation was not delivered';
        try {
          await browser.waitUntil(() => isSelected(result), {
            timeout: 500,
            interval: 50,
            timeoutMsg,
          });
          return result;
        } catch (error: unknown) {
          if (!(error instanceof Error) || error.message !== timeoutMsg)
            throw error;
        }
      } else {
        await waitUntilValue(
          async () => observedValue(await isSelected(result)),
          (selected) => selected,
          { description: `selected layer ${JSON.stringify(path)}` },
        );
        return result;
      }
    }
    throw new Error('Layer activation exhausted its bounded retry');
  };
  return {
    async selectLayerPath(path): Promise<void> {
      await selectPath(path);
    },
    async addLayerPathToSelection(path): Promise<void> {
      const result = await resolve(path);
      if (await isSelected(result)) return;
      const { visible } = await viewport.geometry(result);
      // Shift selects a contiguous range, including intervening parent rows.
      await input.clickBounds(visible, { whileHolding: ['Meta'] });
      await waitUntilValue(
        async () => observedValue(await isSelected(result)),
        (selected) => selected,
        { description: `added layer ${JSON.stringify(path)}` },
      );
    },
    async dragLayerPath(source, targetPath, placement): Promise<void> {
      await resolve(targetPath);
      const sourceResult = await selectPath(source);
      const targetResult = await resolve(targetPath);
      // Resolving another path may unmount the previous source. Restore and
      // align the earlier row, then map BOTH fresh controls in the same window.
      const earlier =
        sourceResult.row.position < targetResult.row.position
          ? source
          : targetPath;
      const earlierResult = await resolve(earlier);
      await viewport.align(earlierResult.row.position);
      const window = await viewport.readWindow();
      for (const result of [sourceResult, targetResult]) {
        if (
          !window.rows.some(
            (row) =>
              row.position === result.row.position &&
              row.name === result.row.name &&
              row.level === result.row.level &&
              row.setSize === result.row.setSize,
          )
        )
          throw new Error(
            'Layer drag endpoints cannot share one viewport; a continuing physical drag transport is required',
          );
      }
      const sourceBounds = (await viewport.geometry(sourceResult)).visible;
      const targetBounds = (await viewport.geometry(targetResult)).visible;
      if (!sameLayerWindow(window, await viewport.readWindow()))
        throw new Error('Layer window changed while preparing drag endpoints');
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
      const maxExpansions = paths.reduce((sum, path) => sum + path.length, 0);
      for (let expansion = 0; expansion <= maxExpansions; expansion++) {
        // One complete UI scan owns all ordinals. Expanding any prefix retires
        // the whole observation, so an earlier path cannot retain a stale index.
        const results = await observePaths(paths);
        const blocked = results.find((result) => result.kind === 'expand');
        if (!blocked)
          return results
            .map((result, index) => ({
              name: paths[index]!.at(-1)!,
              position: result.row.position,
            }))
            .sort((a, b) => a.position - b.position)
            .map((row) => row.name);
        await expandPrefix(viewport, blocked, input);
      }
      throw new Error(
        'Layer paths did not resolve after bounded ancestor expansion',
      );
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
