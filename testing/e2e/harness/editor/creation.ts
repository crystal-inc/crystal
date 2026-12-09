import { browser } from '@wdio/globals';

import {
  findAllByAccessibleName,
  findAllElements,
  findUniqueByAccessibleName,
  waitForUniqueByAccessibleName,
} from '../core/accessibility/element.ts';
import { observedValue, waitUntilValue } from '../core/wait.ts';
import { requireNativeRuntimeCommand } from '../../services/nativeRuntime/runtimeCommands.ts';
import type {
  Point,
  PointerInput,
  Rect,
  RelativePoint,
} from '../core/input/input.ts';
import type { E2ETarget } from '../core/runtime/target.ts';
import type { AutomationProfile } from '../core/runtime/automationProfile.ts';
import { accessibilityAdapterKey } from '../core/runtime/adapters.ts';
import type { CanvasHarness } from './canvas.ts';

export type CreationTool =
  | 'rectangle'
  | 'ellipse'
  | 'polygon'
  | 'star'
  | 'frame'
  | 'section'
  | 'slice'
  | 'line'
  | 'arrow'
  | 'text'
  | 'image';

interface MenuToolSelection {
  readonly menu: 'Frame' | 'Shapes';
  readonly item: string;
}

type ToolSelection =
  | MenuToolSelection
  | Readonly<{ control: string; menu?: never; item?: never }>;

const TOOL_SELECTIONS = {
  rectangle: { menu: 'Shapes', item: 'Rectangle' },
  ellipse: { menu: 'Shapes', item: 'Ellipse' },
  polygon: { menu: 'Shapes', item: 'Polygon' },
  star: { menu: 'Shapes', item: 'Star' },
  frame: { menu: 'Frame', item: 'Frame' },
  section: { menu: 'Frame', item: 'Section' },
  slice: { menu: 'Frame', item: 'Slice' },
  line: { menu: 'Shapes', item: 'Line' },
  arrow: { menu: 'Shapes', item: 'Arrow' },
  text: { control: 'Text' },
  image: { menu: 'Shapes', item: 'Image' },
} satisfies Record<CreationTool, ToolSelection>;

const EDITOR_TOOLBAR_NAME = 'Editor tools';

/** Read the selected creation tool from the observable toolbar, without changing it. */
export async function isCreationToolSelected(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): Promise<boolean> {
  if (accessibilityAdapterKey(target, automationProfile) !== 'web-aria')
    return false;
  const labels = Object.values(TOOL_SELECTIONS).flatMap((selection) =>
    'control' in selection
      ? [selection.control]
      : [selection.menu, selection.item],
  );
  return browser.execute((creationLabels: readonly string[]) => {
    const toolbar = document.querySelector('[aria-label="Editor tools"]');
    if (toolbar === null) throw new Error('Editor toolbar is not mounted');
    return Array.from(
      toolbar.querySelectorAll('button[aria-pressed="true"]'),
    ).some((button) =>
      creationLabels.includes(
        button.getAttribute('aria-label') ?? button.textContent?.trim() ?? '',
      ),
    );
  }, labels);
}

/**
 * Observe completed, non-sticky shape creation after it returns to Move.
 * Held/sticky gestures and inline text editing need their own completion signals.
 */
export async function waitForCompletedCreation(viewId: string): Promise<void> {
  await waitUntilValue(
    async () =>
      observedValue(
        await browser.execute(
          (viewId: string, toolbarName: string) => {
            const toolbars = document.querySelectorAll<HTMLElement>(
              `[role="toolbar"][aria-label="${toolbarName}"]`,
            );
            const moves =
              toolbars[0]?.querySelectorAll<HTMLButtonElement>(
                'button[aria-label="Move"]',
              ) ?? [];
            const views = Array.from(
              document.querySelectorAll<HTMLElement>('[data-canvas-view]'),
            ).filter((view) => view.dataset.canvasView === viewId);
            const mirrors =
              views[0]?.querySelectorAll<HTMLElement>(
                '[data-canvas-accessibility-root][role="main"][aria-label="Canvas"]',
              ) ?? [];
            for (const [name, count] of [
              ['Editor tools toolbar', toolbars.length],
              ['Move tool', moves.length],
              [`canvas view ${JSON.stringify(viewId)}`, views.length],
              [`canvas mirror for ${JSON.stringify(viewId)}`, mirrors.length],
            ] as const) {
              if (count > 1)
                throw new Error(`Expected one ${name}, found ${count}`);
            }
            return {
              toolbarCount: toolbars.length,
              moveCount: moves.length,
              movePressed: moves[0]?.getAttribute('aria-pressed') ?? null,
              viewCount: views.length,
              mirrorCount: mirrors.length,
              mirrorBusy: mirrors[0]?.getAttribute('aria-busy') ?? null,
            };
          },
          viewId,
          EDITOR_TOOLBAR_NAME,
        ),
      ),
    (state) =>
      state.toolbarCount === 1 &&
      state.moveCount === 1 &&
      state.movePressed === 'true' &&
      state.viewCount === 1 &&
      state.mirrorCount === 1 &&
      (state.mirrorBusy === null || state.mirrorBusy === 'false'),
    {
      description: `completed creation in canvas view ${JSON.stringify(viewId)}`,
    },
  );
}

export interface CreationActions {
  selectTool(tool: CreationTool): Promise<void>;
  setPanels(state: 'open' | 'closed'): Promise<void>;
  clickCanvas(point: Point): Promise<void>;
  dragCanvas(from: Point, to: Point): Promise<void>;
}

export interface FramePresetChoice {
  readonly name: string;
  readonly width: number;
  readonly height: number;
}

function normalizedVisibleText(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

/** Select one rendered frame-preset row through its user-visible label. */
export async function selectFramePreset(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  input: PointerInput,
  preset: FramePresetChoice,
): Promise<void> {
  await waitForUniqueByAccessibleName(
    target,
    automationProfile,
    'Create Frame',
  );

  const expected = `${preset.name} ${preset.width} × ${preset.height}`;
  const buttons = await findAllElements<WebdriverIO.Element>(browser, 'button');
  const labels = await Promise.all(
    buttons.map(async (button) =>
      normalizedVisibleText(await button.getText()),
    ),
  );
  const matches = buttons.filter((_, index) => labels[index] === expected);
  if (matches.length !== 1) {
    throw new Error(
      `Expected one visible frame preset ${JSON.stringify(expected)}, found ${matches.length}`,
    );
  }
  const match = matches[0];
  if (match === undefined) {
    throw new Error(
      `Visible frame-preset lookup lost its sole match for ${JSON.stringify(expected)}`,
    );
  }
  await input.clickControl(match);
}

async function setNamedToggleState(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  input: PointerInput,
  desiredControlName: string,
  oppositeControlName: string,
): Promise<void> {
  const desired = await findAllByAccessibleName(
    target,
    automationProfile,
    desiredControlName,
    browser,
  );
  if (desired.length > 1) {
    throw new Error(
      `Expected at most one accessible name ${JSON.stringify(desiredControlName)}, found ${desired.length}`,
    );
  }
  if (desired.length === 1) return;

  const opposite = await waitForUniqueByAccessibleName(
    target,
    automationProfile,
    oppositeControlName,
  );
  // Panel state is a test precondition, not the interaction under test. Drive
  // it atomically through the page runtime on native targets so a chrome
  // control cannot make canvas-gesture coverage flaky. Tool selection and all
  // canvas gestures continue through the target's real pointer adapter.
  if (target.os === 'macos') {
    requireNativeRuntimeCommand(browser, 'crystalActivateAccessibleControl');
    await browser.crystalActivateAccessibleControl({
      controlName: oppositeControlName,
      textInput: null,
    });
  } else {
    await input.clickControl(opposite);
  }
  await waitForUniqueByAccessibleName(
    target,
    automationProfile,
    desiredControlName,
  );
}

function relativeCanvasPoint(bounds: Rect, point: Point): RelativePoint {
  return {
    x: (point.x - bounds.x) / bounds.width,
    y: (point.y - bounds.y) / bounds.height,
  };
}

async function ensureMenuOpen(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  input: PointerInput,
  label: MenuToolSelection['menu'],
): Promise<WebdriverIO.Element> {
  const popupName = `${label} options`;
  const openPopups = await findAllByAccessibleName(
    target,
    automationProfile,
    popupName,
    browser,
  );
  if (openPopups.length > 1) {
    throw new Error(
      `Expected at most one accessible name ${JSON.stringify(popupName)}, found ${openPopups.length}`,
    );
  }
  const openPopup = openPopups[0];
  if (openPopup !== undefined) return openPopup;

  await input.clickControl(
    await waitForUniqueByAccessibleName(
      target,
      automationProfile,
      `${label} menu`,
    ),
  );
  return waitForUniqueByAccessibleName(target, automationProfile, popupName);
}

async function selectMenuTool(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  input: PointerInput,
  selection: MenuToolSelection,
): Promise<void> {
  const popup = await ensureMenuOpen(
    target,
    automationProfile,
    input,
    selection.menu,
  );
  const matches = await findAllByAccessibleName(
    target,
    automationProfile,
    selection.item,
    popup,
  );
  const controls =
    accessibilityAdapterKey(target, automationProfile) === 'web-aria'
      ? (
          await Promise.all(
            matches.map(async (match) => ({
              match,
              tagName: await match.getTagName(),
            })),
          )
        )
          .filter(({ tagName }) => tagName.toLowerCase() === 'button')
          .map(({ match }) => match)
      : matches;
  if (controls.length !== 1) {
    throw new Error(
      `Expected one actionable menu item ${JSON.stringify(selection.item)}, found ${controls.length}`,
    );
  }
  const control = controls[0];
  if (control === undefined) {
    throw new Error(
      `Actionable menu item query lost its sole match for ${JSON.stringify(selection.item)}`,
    );
  }
  // A menu item is not activated by name on Mac2 — the menu stays open and
  // nothing fires — so this one is aimed at.
  await input.clickControl(control, { mustBeAimed: 'menu-item' });
}

export function createCreationActions(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  input: PointerInput,
  canvas: CanvasHarness,
): CreationActions {
  return {
    async selectTool(tool: CreationTool): Promise<void> {
      const selection = TOOL_SELECTIONS[tool];
      if ('menu' in selection) {
        await selectMenuTool(target, automationProfile, input, selection);
        return;
      }
      const toolbar = await waitForUniqueByAccessibleName(
        target,
        automationProfile,
        EDITOR_TOOLBAR_NAME,
      );
      await input.clickControl(
        await findUniqueByAccessibleName(
          target,
          automationProfile,
          selection.control,
          toolbar,
        ),
      );
    },
    async setPanels(state: 'open' | 'closed'): Promise<void> {
      // Layers now float directly on the canvas once content exists; only the
      // inspector remains a collapsible panel with a shell toggle.
      await setNamedToggleState(
        target,
        automationProfile,
        input,
        state === 'open' ? 'Hide inspector' : 'Show inspector',
        state === 'open' ? 'Show inspector' : 'Hide inspector',
      );
    },
    async clickCanvas(point: Point): Promise<void> {
      const pointSnapshot = { x: point.x, y: point.y };
      const bounds = await canvas.bounds();
      await input.clickBounds(bounds, {
        at: relativeCanvasPoint(bounds, pointSnapshot),
      });
    },
    async dragCanvas(from: Point, to: Point): Promise<void> {
      const fromSnapshot = { x: from.x, y: from.y };
      const toSnapshot = { x: to.x, y: to.y };
      const bounds = await canvas.bounds();
      await input.dragBounds({
        bounds,
        from: relativeCanvasPoint(bounds, fromSnapshot),
        to: relativeCanvasPoint(bounds, toSnapshot),
      });
    },
  };
}
