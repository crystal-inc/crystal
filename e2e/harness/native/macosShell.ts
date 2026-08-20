import { browser } from "@wdio/globals";

import { createControlActivation } from "../core/input/controlActivation.ts";
import type { InputProgramExecutor } from "../core/input/composer.ts";
import { createInputProgramTransport } from "../core/input/transport/transport.ts";
import { createKeyboard, type Keyboard } from "../core/input/keyboard.ts";
import {
  nativeAdapterKey,
  type NativeAdapterCapability,
} from "../core/runtime/adapters.ts";
import type { E2ETarget } from "../core/runtime/target.ts";
import type { AutomationProfile } from "../core/runtime/automationProfile.ts";

/**
 * Typed macOS-native (Appium Mac2 / XCTest) extensions.
 *
 * Everything the shared cross-platform harness cannot express lives here: the
 * OS window, the application menu, the system pasteboard, open/save panels,
 * deep links, and permission prompts. Each function is a thin, typed wrapper
 * over a `macos:` execute-method, a W3C key action through the native input
 * binding, or a Mac2 element query — never an editor gesture and never a
 * product-command backdoor.
 *
 * BOUNDARY: this is core E2E code, so it never imports editor harness. It is
 * consumed only by the macOS-native specs (and by `files.ts` for the native
 * file-import transport). Every primitive gates on a native OS-shell
 * `Capability`; on a non-macOS target the call throws
 * `CapabilityUnavailableError` rather than silently emulating an OS surface the
 * target does not have.
 */

/**
 * The packaged macOS app's bundle identifier. Duplicated from
 * `config/targets/macos.ts` deliberately — configuration imports the harness, not
 * the reverse, so the native primitives keep a local copy rather than creating
 * an import cycle. The two must stay in lockstep by hand.
 */
const MACOS_BUNDLE_ID = "com.crystal.design";

/** Mac2 class-chain locating the application's front window. */
const FRONT_WINDOW_SELECTOR = "-ios class chain:**/XCUIElementTypeWindow[1]";

/** Predicate matching an affirmative system-dialog button. */
const PERMISSION_ACCEPT_SELECTOR =
  "-ios predicate string:title == 'Allow' OR title == 'OK'";

/** Predicate matching a dismissive system-dialog button. */
const PERMISSION_DISMISS_SELECTOR =
  "-ios predicate string:title == \"Don't Allow\" OR title == 'Cancel'";

export interface WindowSize {
  readonly width: number;
  readonly height: number;
}

export interface MacOsShell {
  /** Close the application's front window (⌘W). */
  closeWindow(): Promise<void>;
  /** Bring the application (and its window) back to the foreground. */
  reopenWindow(): Promise<void>;
  /** The accessible title of the application's front window. */
  windowTitle(): Promise<string>;
  /** The device-pixel size of the application's front window. */
  windowSize(): Promise<WindowSize>;
  /** Drive a native application-menu key equivalent (e.g. `"Meta+n"`). */
  pressMenuShortcut(chord: string): Promise<void>;
  /** Read the system pasteboard as decoded UTF-8 text. */
  readClipboard(): Promise<string>;
  /** Write UTF-8 text to the system pasteboard. */
  writeClipboard(text: string): Promise<void>;
  /** Select `absolutePath` in a native open panel (NSOpenPanel). */
  chooseFileInOpenDialog(absolutePath: string): Promise<void>;
  /** Open a `crystal://` deep link through the OS URL handler. */
  openDeepLink(url: string): Promise<void>;
  /** Accept the frontmost system permission prompt. */
  acceptPermissionPrompt(): Promise<void>;
  /** Dismiss the frontmost system permission prompt. */
  dismissPermissionPrompt(): Promise<void>;
}

function requireMacOsCapability(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  capability: NativeAdapterCapability,
): void {
  nativeAdapterKey(target, automationProfile, capability);
}

export function createMacOsShell(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): MacOsShell {
  // The macOS key binding is the same one `createInput` uses for the macOS
  // target, so menu key equivalents and dialog typing go through the exact W3C
  // action path the rest of the harness does — no parallel keystroke logic.
  const executeProgram: InputProgramExecutor = async (program) => {
    await createInputProgramTransport(
      target,
      automationProfile,
      program,
      browser,
    ).perform(program);
  };
  const keyboard: Keyboard = createKeyboard(executeProgram);
  const controlActivation = createControlActivation(target, automationProfile, {
    driver: browser,
    executeProgram,
  });
  const clickElement = async (selector: string): Promise<void> => {
    const candidate = browser.$(selector);
    const activation = await controlActivation.prepare({
      elementId: await candidate.elementId,
    } as WebdriverIO.Element);
    await activation.activate();
  };

  return Object.freeze({
    async closeWindow(): Promise<void> {
      requireMacOsCapability(target, automationProfile, "nativeWindow");
      await keyboard.press("Meta+W");
    },
    async reopenWindow(): Promise<void> {
      requireMacOsCapability(target, automationProfile, "nativeWindow");
      await browser.execute("macos: activateApp", {
        bundleId: MACOS_BUNDLE_ID,
      });
    },
    async windowTitle(): Promise<string> {
      requireMacOsCapability(target, automationProfile, "nativeWindow");
      const win = await browser.$(FRONT_WINDOW_SELECTOR);
      const title = await win.getAttribute("title");
      if (title === null) {
        throw new Error("Native front window exposes no accessible title");
      }
      return title;
    },
    async windowSize(): Promise<WindowSize> {
      requireMacOsCapability(target, automationProfile, "nativeWindow");
      const win = await browser.$(FRONT_WINDOW_SELECTOR);
      const rect = await browser.getElementRect(await win.elementId);
      return Object.freeze({ width: rect.width, height: rect.height });
    },
    async pressMenuShortcut(chord: string): Promise<void> {
      requireMacOsCapability(target, automationProfile, "nativeMenu");
      await keyboard.press(chord);
    },
    async readClipboard(): Promise<string> {
      requireMacOsCapability(target, automationProfile, "nativeClipboard");
      const encoded = await browser.getClipboard("plaintext");
      return Buffer.from(encoded, "base64").toString("utf8");
    },
    async writeClipboard(text: string): Promise<void> {
      requireMacOsCapability(target, automationProfile, "nativeClipboard");
      await browser.setClipboard(
        Buffer.from(text, "utf8").toString("base64"),
        "plaintext",
      );
    },
    async chooseFileInOpenDialog(absolutePath: string): Promise<void> {
      requireMacOsCapability(target, automationProfile, "nativeDialog");
      // Reveal the panel's "Go to folder" sheet, type the absolute path, then
      // confirm the sheet and the open.
      await keyboard.press("Meta+Shift+G");
      await keyboard.type(absolutePath);
      await keyboard.press("Enter");
      await keyboard.press("Enter");
    },
    async openDeepLink(url: string): Promise<void> {
      requireMacOsCapability(target, automationProfile, "deepLink");
      await browser.execute("macos: deepLink", {
        url,
        bundleId: MACOS_BUNDLE_ID,
      });
    },
    async acceptPermissionPrompt(): Promise<void> {
      requireMacOsCapability(target, automationProfile, "permissionPrompt");
      await clickElement(PERMISSION_ACCEPT_SELECTOR);
    },
    async dismissPermissionPrompt(): Promise<void> {
      requireMacOsCapability(target, automationProfile, "permissionPrompt");
      await clickElement(PERMISSION_DISMISS_SELECTOR);
    },
  });
}
