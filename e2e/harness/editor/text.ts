import { browser } from '@wdio/globals';

import {
  domElementBounds,
  elementBounds,
  findAllByAccessibleName,
  isRetryableElementLookupError,
  readElementFocused,
  waitForUniqueByAccessibleName,
} from '../core/accessibility/element.ts';
import type {
  BoundsDragOptions,
  Input,
  RelativePoint,
} from '../core/input/input.ts';
import { accessibilityAdapterKey } from '../core/runtime/adapters.ts';
import type { AutomationProfile } from '../core/runtime/automationProfile.ts';
import type { E2ETarget } from '../core/runtime/target.ts';
import {
  observedValue,
  retryableObservation,
  waitUntilValue,
} from '../core/wait.ts';

export interface TextEditorHarness {
  waitForActive(): Promise<void>;
  waitForInactive(): Promise<void>;
  content(): Promise<string>;
  waitForContent(expected: string): Promise<void>;
  type(text: string): Promise<void>;
  placeCursor(offset: number): Promise<void>;
  selectRange(anchorOffset: number, focusOffset: number): Promise<void>;
  dragSelect(from: RelativePoint, to: RelativePoint): Promise<void>;
  moveCursor(
    direction: 'left' | 'right' | 'up' | 'down',
    count?: number,
  ): Promise<void>;
  selectAll(): Promise<void>;
  deleteSelection(): Promise<void>;
}

export function createTextEditor(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  input: Pick<Input, 'keyboard' | 'dragBounds'>,
): TextEditorHarness {
  async function waitForActive(): Promise<void> {
    await waitUntilValue(
      async () => {
        let matches: readonly WebdriverIO.Element[];
        try {
          matches = await findAllByAccessibleName(
            target,
            automationProfile,
            'Text editor',
            browser,
          );
        } catch (error: unknown) {
          if (isRetryableElementLookupError(error)) {
            return retryableObservation(error);
          }
          throw error;
        }

        if (matches.length > 1) {
          throw new Error(
            `Expected one active text editor, found ${matches.length}`,
          );
        }
        const editor = matches[0];
        if (editor === undefined) {
          return retryableObservation(
            new Error('Text editor is not materialized'),
          );
        }

        try {
          return observedValue(
            await readElementFocused(target, automationProfile, editor),
          );
        } catch (error: unknown) {
          if (isRetryableElementLookupError(error)) {
            return retryableObservation(error);
          }
          throw error;
        }
      },
      (focused) => focused,
      { description: 'active text editor to own keyboard focus' },
    );
  }

  async function waitForInactive(): Promise<void> {
    await waitUntilValue(
      async () => {
        let matches: readonly WebdriverIO.Element[];
        try {
          matches = await findAllByAccessibleName(
            target,
            automationProfile,
            'Text editor',
            browser,
          );
        } catch (error: unknown) {
          if (isRetryableElementLookupError(error)) {
            return retryableObservation(error);
          }
          throw error;
        }

        if (matches.length > 1) {
          throw new Error(
            `Expected at most one active text editor, found ${matches.length}`,
          );
        }
        return observedValue(matches.length === 0);
      },
      (inactive) => inactive,
      { description: 'text editor to become inactive' },
    );
  }

  async function activeEditorBounds() {
    const element = await waitForUniqueByAccessibleName(
      target,
      automationProfile,
      'Text editor',
    );
    return accessibilityAdapterKey(target, automationProfile) === 'web-aria'
      ? domElementBounds(element)
      : elementBounds(element);
  }

  async function readContent(): Promise<string> {
    const editor = await waitForUniqueByAccessibleName(
      target,
      automationProfile,
      'Text editor',
    );
    if (accessibilityAdapterKey(target, automationProfile) === 'web-aria') {
      return editor.getText();
    }
    const value = await editor.getAttribute('value');
    if (value === null) return '';
    // XCTest serializes the contenteditable document boundary as one trailing
    // line feed. Remove only that structural sentinel; an intentional final
    // blank paragraph remains represented by the preceding line feed.
    return value.endsWith('\n') ? value.slice(0, -1) : value;
  }

  function requireNonNegativeInteger(value: number, label: string): void {
    if (!Number.isInteger(value) || value < 0) {
      throw new Error(`${label} must be a non-negative integer`);
    }
  }

  async function pressRepeatedly(chord: string, count: number): Promise<void> {
    for (let index = 0; index < count; index += 1) {
      await input.keyboard.press(chord);
    }
  }

  async function placeCursor(offset: number): Promise<void> {
    requireNonNegativeInteger(offset, 'Text cursor offset');
    await waitForActive();
    // Start from a deterministic document boundary. Meta+ArrowUp is handled
    // inconsistently when ProseMirror currently owns an AllSelection (it can
    // collapse at the end); select-all followed by ArrowLeft always collapses
    // to the first valid text position on both web and the native WebView.
    await input.keyboard.press('Meta+a');
    await input.keyboard.press('ArrowLeft');
    await pressRepeatedly('ArrowRight', offset);
  }

  return {
    waitForActive,
    waitForInactive,
    content: readContent,
    async waitForContent(expected: string): Promise<void> {
      await waitUntilValue(
        async () => observedValue(await readContent()),
        (content) => content === expected,
        { description: `active text content ${JSON.stringify(expected)}` },
      );
    },
    async type(text: string): Promise<void> {
      if (text.length === 0) {
        throw new Error('Text typing requires non-empty text');
      }
      await waitForActive();
      await input.keyboard.type(text);
    },
    placeCursor,
    async dragSelect(from: RelativePoint, to: RelativePoint): Promise<void> {
      const options: BoundsDragOptions = {
        bounds: await activeEditorBounds(),
        from,
        to,
      };
      await input.dragBounds(options);
    },
    async selectRange(
      anchorOffset: number,
      focusOffset: number,
    ): Promise<void> {
      requireNonNegativeInteger(anchorOffset, 'Text range anchor');
      requireNonNegativeInteger(focusOffset, 'Text range focus');
      await placeCursor(anchorOffset);
      const direction = focusOffset < anchorOffset ? 'Left' : 'Right';
      await pressRepeatedly(
        `Shift+Arrow${direction}`,
        Math.abs(focusOffset - anchorOffset),
      );
    },
    async moveCursor(direction, count = 1): Promise<void> {
      if (!Number.isInteger(count) || count <= 0) {
        throw new Error(
          'Text cursor movement count must be a positive integer',
        );
      }
      await waitForActive();
      const key = `${direction[0]!.toUpperCase()}${direction.slice(1)}`;
      await pressRepeatedly(`Arrow${key}`, count);
    },
    async selectAll(): Promise<void> {
      await waitForActive();
      await input.keyboard.press('Meta+a');
    },
    async deleteSelection(): Promise<void> {
      await waitForActive();
      await input.keyboard.press('Backspace');
    },
  };
}
