import { expect } from "@wdio/globals";

import { createMacOsShell } from "../../harness/native/macosShell.ts";
import { currentTarget } from "../../harness/core/runtime/target.ts";
import { currentAutomationProfile } from "../../harness/core/runtime/automationProfile.ts";

// macOS-ONLY native window coverage. Behavioral runs are HUMAN-GATED and run
// only on the packaged Metal app (Appium Mac2). This file only has to typecheck
// under `pnpm --dir e2e check-types`. It drives the OS window through the typed `native.ts`
// extensions; every call is capability-guarded, so it throws
// `CapabilityUnavailableError` if ever pointed at a non-macOS target.
//
// Only behaviors the product actually exposes are asserted; window close/reopen,
// frame persistence, and menu key equivalents depend on product surfaces that do
// not exist yet and are honest `it.skip`s.

describe("macOS window management", () => {
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("reports the front window title", async () => {
    const native = createMacOsShell(
      currentTarget(),
      currentAutomationProfile(),
    );
    const title = await native.windowTitle();
    expect(typeof title).toBe("string");
  });

  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it("reports a positive front window size", async () => {
    const native = createMacOsShell(
      currentTarget(),
      currentAutomationProfile(),
    );
    const size = await native.windowSize();
    expect(size.width).toBeGreaterThan(0);
    expect(size.height).toBeGreaterThan(0);
  });

  // Close the window, then bring it back. Pending: the product exposes no
  // reopen affordance (no window menu / dock re-open contract), so a
  // close→reopen round trip cannot yet be asserted end to end.
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it.skip("closes and reopens the window (no product reopen affordance)", async () => {
    const native = createMacOsShell(
      currentTarget(),
      currentAutomationProfile(),
    );
    await native.closeWindow();
    await native.reopenWindow();
    const title = await native.windowTitle();
    expect(typeof title).toBe("string");
  });

  // Window title/size persist across an app restart. Pending: the product does
  // not persist its window frame, so there is no persisted geometry to assert.
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it.skip("persists window title and size across a restart (no frame persistence)", async () => {
    const native = createMacOsShell(
      currentTarget(),
      currentAutomationProfile(),
    );
    const before = await native.windowSize();
    expect(before.width).toBeGreaterThan(0);
  });

  // A native application-menu key equivalent triggers its menu item. Pending:
  // the product ships no native application menu with observable items yet, so
  // there is no menu action to assert.
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it.skip("triggers a native menu item via its key equivalent (no product menu)", async () => {
    const native = createMacOsShell(
      currentTarget(),
      currentAutomationProfile(),
    );
    await native.pressMenuShortcut("Meta+n");
  });
});
