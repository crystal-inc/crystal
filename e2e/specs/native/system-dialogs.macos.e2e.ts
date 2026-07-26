import { expect } from "@wdio/globals";

import { createFileTransport } from "../../harness/core/files.ts";
import { createMacOsShell } from "../../harness/native/macosShell.ts";
import { currentTarget } from "../../harness/core/runtime/target.ts";
import { currentAutomationProfile } from "../../harness/core/runtime/automationProfile.ts";

// macOS-ONLY native system-dialog coverage. Behavioral runs are HUMAN-GATED and
// run only on the packaged Metal app (Appium Mac2). This file only has to
// typecheck under `pnpm --dir e2e check-types`. It drives system panels/prompts through the
// typed, capability-guarded `native.ts` extensions.
//
// Per the plan, native system-dialog scenarios are asserted ONLY where the
// product exposes them. The product does not yet expose native open/save panels,
// deep links, or permission prompts as observable flows, so these are honest
// `it.skip`s that still exercise the typed native surface (and, for import, the
// native branch of the `files.ts` transport).

describe("macOS system dialogs", () => {
  // Import through the native open panel (NSOpenPanel). Pending: requires a
  // committed sample document (see `files.ts` NOTE) AND a stable native panel
  // automation the product opens from a visible control.
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it.skip("imports a document through the native open panel (needs sample doc + panel flow)", async () => {
    const target = currentTarget();
    const files = createFileTransport(target, currentAutomationProfile());
    await files.importDocument("clean-import.fig");
  });

  // Open a `glaze://` deep link. Pending: the product registers no deep-link URL
  // scheme yet, so there is nothing for the OS handler to route to.
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it.skip("opens a glaze:// deep link (no registered URL scheme)", async () => {
    const native = createMacOsShell(
      currentTarget(),
      currentAutomationProfile(),
    );
    await native.openDeepLink("glaze://open");
  });

  // Answer a system permission prompt. Pending: the product requests no OS
  // permissions, so no prompt is raised to accept or dismiss.
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it.skip("accepts and dismisses a permission prompt (no product permission request)", async () => {
    const native = createMacOsShell(
      currentTarget(),
      currentAutomationProfile(),
    );
    await native.acceptPermissionPrompt();
    await native.dismissPermissionPrompt();
  });

  // Round-trip the system pasteboard. Pending: a raw pasteboard round-trip is a
  // native-capability check, not a product-exposed behavior; it is skipped until
  // a product flow (e.g. copy-as-SVG) makes the pasteboard content observable.
  // TODO(e2e): Remove this tool-validation test when the real E2E suite replaces the current spike coverage.
  it.skip("round-trips the system pasteboard (no product pasteboard flow)", async () => {
    const native = createMacOsShell(
      currentTarget(),
      currentAutomationProfile(),
    );
    await native.writeClipboard("glaze");
    expect(await native.readClipboard()).toBe("glaze");
  });
});
