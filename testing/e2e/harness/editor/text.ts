import { browser } from '@wdio/globals';

import {
  accessibleElementBounds,
  findAllByAccessibleName,
  isRetryableElementLookupError,
  readElementFocused,
  waitForUniqueByAccessibleName,
} from '../core/accessibility/element.ts';
import { readSerializedValue } from '../core/accessibility/serializedValue.ts';
import type {
  BoundsDragOptions,
  Input,
  RelativePoint,
} from '../core/input/input.ts';
import { KEYBOARD_SEQUENCE_INTERVAL_MS } from '../core/input/motionProfile.ts';
import { accessibilityAdapterKey } from '../core/runtime/adapters.ts';
import type { AutomationProfile } from '../core/runtime/automationProfile.ts';
import type { E2ETarget } from '../core/runtime/target.ts';
import {
  observedValue,
  retryableObservation,
  waitUntilValue,
} from '../core/wait.ts';

interface AdvancedTextOptionsHarness {
  readonly target: Readonly<E2ETarget>;
  readonly automationProfile: Readonly<AutomationProfile>;
  readonly editor: {
    property(name: string): Promise<{
      click(): Promise<void>;
      waitForValue(expected: string): Promise<void>;
    }>;
  };
}

/** Reveal the current text section, including when a previous selection left it open. */
export async function showAdvancedTextOptions(
  harness: AdvancedTextOptionsHarness,
): Promise<void> {
  const showName = 'Show advanced text options';
  const hideName = 'Hide advanced text options';
  const closed = await waitUntilValue(
    async () => {
      try {
        const show = await findAllByAccessibleName(
          harness.target,
          harness.automationProfile,
          showName,
        );
        const hide = await findAllByAccessibleName(
          harness.target,
          harness.automationProfile,
          hideName,
        );
        if (show.length + hide.length > 1)
          throw new Error('Expected one advanced text options disclosure');
        if (show.length + hide.length === 0)
          return retryableObservation(
            new Error('Advanced text options disclosure is not materialized'),
          );
        return observedValue(show.length === 1);
      } catch (error: unknown) {
        if (isRetryableElementLookupError(error))
          return retryableObservation(error);
        throw error;
      }
    },
    () => true,
    { description: 'advanced text options disclosure' },
  );
  if (closed) await (await harness.editor.property(showName)).click();
  await (await harness.editor.property(hideName)).waitForValue('true');
}

export interface TextEditorHarness {
  waitForActive(): Promise<void>;
  waitForInactive(): Promise<void>;
  content(): Promise<string>;
  waitForContent(expected: string): Promise<void>;
  type(text: string): Promise<void>;
  placeCursor(offset: number): Promise<void>;
  waitForRange(anchorOffset: number, focusOffset: number): Promise<void>;
  selectRange(anchorOffset: number, focusOffset: number): Promise<void>;
  dragSelect(from: RelativePoint, to: RelativePoint): Promise<void>;
  moveCursor(
    direction: 'left' | 'right' | 'up' | 'down',
    count?: number,
  ): Promise<void>;
  selectAll(): Promise<void>;
  deleteSelection(): Promise<void>;
  caretVisible(): Promise<boolean>;
  selectionVisible(): Promise<boolean>;
}

interface TextEditingState {
  readonly nodeId: string | null;
  readonly cursorPos: number;
  readonly selectionStart: number | null;
  readonly selectionEnd: number | null;
}

const TEXT_EDITING_STATE_NAME = 'E2E text editing state';

function parseNullablePosition(value: unknown, label: string): number | null {
  if (value === null) return null;
  if (Number.isSafeInteger(value) && typeof value === 'number' && value >= 0) {
    return value;
  }
  throw new Error(`${label} must be null or a non-negative safe integer`);
}

function parseTextEditingState(serialized: string): TextEditingState {
  const value: unknown = JSON.parse(serialized);
  if (value === null || typeof value !== 'object') {
    throw new Error('E2E text editing state must be an object');
  }
  const candidate = value as Readonly<Record<string, unknown>>;
  if (candidate.nodeId !== null && typeof candidate.nodeId !== 'string') {
    throw new Error('E2E text editing state has an invalid node id');
  }
  const cursorPos = parseNullablePosition(candidate.cursorPos, 'Cursor');
  if (cursorPos === null) {
    throw new Error('E2E text editing cursor cannot be null');
  }
  return {
    nodeId: candidate.nodeId,
    cursorPos,
    selectionStart: parseNullablePosition(
      candidate.selectionStart,
      'Selection start',
    ),
    selectionEnd: parseNullablePosition(
      candidate.selectionEnd,
      'Selection end',
    ),
  };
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
    return accessibleElementBounds(target, automationProfile, element);
  }

  async function readContent(): Promise<string> {
    const editor = await waitForUniqueByAccessibleName(
      target,
      automationProfile,
      'Text editor',
    );
    if (accessibilityAdapterKey(target, automationProfile) === 'web-aria') {
      // WebDriver's `getText()` concatenates adjacent ProseMirror block nodes
      // in WebKit (three real `<p>` elements become one line). Read the public
      // contenteditable surface and serialize its top-level blocks explicitly.
      return browser.execute(
        (element: HTMLElement) =>
          Array.from(element.children)
            .map((child) => child.textContent ?? '')
            .join('\n'),
        editor as unknown as HTMLElement,
      );
    }
    const value = await editor.getAttribute('value');
    if (value === null) return '';
    // XCTest serializes the contenteditable document boundary as one trailing
    // line feed. Remove only that structural sentinel; an intentional final
    // blank paragraph remains represented by the preceding line feed.
    return value.endsWith('\n') ? value.slice(0, -1) : value;
  }

  async function readEditingState(): Promise<TextEditingState> {
    const element = await waitForUniqueByAccessibleName(
      target,
      automationProfile,
      TEXT_EDITING_STATE_NAME,
    );
    return readSerializedValue(element, parseTextEditingState);
  }

  async function decorationVisible(
    selector: '.crystal-caret' | '.crystal-text-selection',
  ): Promise<boolean> {
    if (accessibilityAdapterKey(target, automationProfile) === 'web-aria') {
      // Layout snapshots replace these DOM children between frames. Resolve and
      // inspect the current decoration in one page task; a retained WebDriver
      // element may already be detached when its visibility command runs.
      return browser.execute(
        (currentSelector: string) =>
          Array.from(document.querySelectorAll(currentSelector)).some(
            (element) =>
              element.checkVisibility({
                contentVisibilityAuto: true,
                opacityProperty: true,
                visibilityProperty: true,
              }),
          ),
        selector,
      );
    }

    // XCTest cannot address the DOM-only canvas decoration. On native runs,
    // assert the canonical editing state that drives it; the same spec's web
    // partition observes the actual painted DOM decoration above.
    const state = await readEditingState();
    return selector === '.crystal-caret'
      ? state.nodeId !== null &&
          state.selectionStart === null &&
          state.selectionEnd === null
      : state.nodeId !== null &&
          state.selectionStart !== null &&
          state.selectionEnd !== null &&
          state.selectionStart !== state.selectionEnd;
  }

  function requireNonNegativeInteger(value: number, label: string): void {
    if (!Number.isInteger(value) || value < 0) {
      throw new Error(`${label} must be a non-negative integer`);
    }
  }

  async function pressRepeatedly(chord: string, count: number): Promise<void> {
    if (count === 0) return;
    if (count === 1) return input.keyboard.press(chord);
    await input.keyboard.pressSequence(
      Array.from({ length: count }, () => chord),
      {
        intervalMs: KEYBOARD_SEQUENCE_INTERVAL_MS,
      },
    );
  }

  async function placeCursor(offset: number): Promise<void> {
    requireNonNegativeInteger(offset, 'Text cursor offset');
    await waitForActive();
    // Start from a deterministic document boundary. Meta+ArrowUp is handled
    // inconsistently when ProseMirror currently owns an AllSelection (it can
    // collapse at the end); select-all followed by ArrowLeft always collapses
    // to the first valid text position on both web and the native WebView.
    await input.keyboard.pressSequence(
      [
        'Meta+a',
        'ArrowLeft',
        ...Array.from({ length: offset }, () => 'ArrowRight'),
      ],
      { intervalMs: KEYBOARD_SEQUENCE_INTERVAL_MS },
    );
    const expectedCursorPos = offset + 1;
    await waitUntilValue(
      async () => observedValue(await readEditingState()),
      (state) =>
        state.nodeId !== null &&
        state.cursorPos === expectedCursorPos &&
        state.selectionStart === null &&
        state.selectionEnd === null,
      {
        description: `collapsed text cursor at offset ${offset} (ProseMirror position ${expectedCursorPos})`,
      },
    );
  }

  async function waitForRange(
    anchorOffset: number,
    focusOffset: number,
  ): Promise<void> {
    requireNonNegativeInteger(anchorOffset, 'Text range anchor');
    requireNonNegativeInteger(focusOffset, 'Text range focus');
    const expectedStart = Math.min(anchorOffset, focusOffset) + 1;
    const expectedEnd = Math.max(anchorOffset, focusOffset) + 1;
    await waitUntilValue(
      async () => observedValue(await readEditingState()),
      (state) =>
        state.nodeId !== null &&
        state.selectionStart === expectedStart &&
        state.selectionEnd === expectedEnd,
      {
        description: `text range from offset ${anchorOffset} to ${focusOffset} (ProseMirror positions ${expectedStart}–${expectedEnd})`,
      },
    );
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
      if (automationProfile.id === 'macos-embedded') {
        const editor = await waitForUniqueByAccessibleName(
          target,
          automationProfile,
          'Text editor',
        );
        await editor.addValue(text);
        return;
      }
      await input.keyboard.type(text);
    },
    placeCursor,
    waitForRange,
    async dragSelect(from: RelativePoint, to: RelativePoint): Promise<void> {
      const options: BoundsDragOptions = {
        bounds: await activeEditorBounds(),
        from,
        to,
      };
      await input.dragBounds(options);
      await waitUntilValue(
        async () => observedValue(await readEditingState()),
        (state) =>
          state.nodeId !== null &&
          state.selectionStart !== null &&
          state.selectionEnd !== null &&
          state.selectionStart !== state.selectionEnd,
        { description: 'pointer text selection to become an expanded range' },
      );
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
      if (anchorOffset === focusOffset) return;
      await waitForRange(anchorOffset, focusOffset);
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
    caretVisible: () => decorationVisible('.crystal-caret'),
    selectionVisible: () => decorationVisible('.crystal-text-selection'),
  };
}
