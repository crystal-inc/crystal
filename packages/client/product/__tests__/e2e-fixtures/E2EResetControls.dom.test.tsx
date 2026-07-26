import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FIXTURE_ENTRIES } from "@/features/e2e-fixtures/fixtureCatalog";

const { request, subscribe, getSnapshot } = vi.hoisted(() => {
  const snapshot = {
    state: "ready" as const,
    fixtureId: "single-rectangle" as const,
    generation: 3,
    bootId: "boot-1",
    engineId: "engine-1",
    timings: {
      freeze: 1,
      preIdle: 1,
      cancel: 1,
      rebuild: 2,
      transient: 1,
      storage: 1,
      postIdle: 1,
      renderer: 2,
      accessibility: 2,
      validate: 1,
    },
  };
  return {
    request: vi.fn(async () => undefined),
    subscribe: vi.fn(() => () => undefined),
    getSnapshot: vi.fn(() => snapshot),
  };
});

vi.mock("@/features/e2e-fixtures/productionReset", () => ({
  resetCoordinator: { request, subscribe, getSnapshot },
}));

import { E2EResetControls } from "@/features/e2e-fixtures/E2EResetControls";

describe("E2EResetControls", () => {
  beforeEach(() => request.mockClear());

  it("exposes one stable reset action per fixture and a native-readable status value", async () => {
    const user = userEvent.setup();
    render(<E2EResetControls />);

    const buttons = screen.getAllByRole("button", {
      name: /^Reset E2E fixture:/,
    });
    expect(buttons).toHaveLength(FIXTURE_ENTRIES.length);
    for (const button of buttons) {
      expect(button.classList.contains("size-1")).toBe(true);
    }
    await user.click(
      screen.getByRole("button", {
        name: "Reset E2E fixture: text-editing",
      }),
    );
    expect(request).toHaveBeenCalledWith("text-editing");

    const status = screen.getByLabelText("E2E reset status");
    expect(status).toBeInstanceOf(HTMLInputElement);
    expect((status as HTMLInputElement).readOnly).toBe(true);
    expect(JSON.parse(status.getAttribute("value") ?? "")).toMatchObject({
      state: "ready",
      fixtureId: "single-rectangle",
      generation: 3,
      bootId: "boot-1",
      engineId: "engine-1",
    });
  });
});
