import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useRendererStatusStore } from "@/features/editor/core/stores/rendererStatus";

const rendererKind = vi.hoisted(() => ({
  current: "wasm" as "wasm" | "native",
}));
const reset = vi.hoisted(() => {
  const snapshot = {
    state: "ready" as const,
    scenarioId: "empty" as const,
    viewport: { x: 275, y: -140, scale: 0.125 },
    sessionStorage: "clear" as const,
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

vi.mock("@/platform", async (importOriginal) => {
  const platform = await importOriginal<typeof import("@/platform")>();
  return {
    ...platform,
    getClientHost: () => ({ renderer: { kind: rendererKind.current } }),
  };
});

vi.mock("@/features/e2e-fixtures/reset", () => ({
  resetCoordinator: reset,
}));

import { E2EBridge } from "@/features/e2e-fixtures/E2EBridge";

describe("E2EBridge", () => {
  beforeEach(() => {
    rendererKind.current = "wasm";
    reset.request.mockClear();
    useRendererStatusStore.getState().setRendererStatus({ kind: "pending" });
  });

  afterEach(cleanup);

  it("prepares an exact viewport and reports the applied precondition", async () => {
    render(<E2EBridge />);

    expect(screen.getByLabelText("Canvas renderer: Loading")).toBeDefined();
    act(() =>
      useRendererStatusStore.getState().setRendererStatus({ kind: "ready" }),
    );
    expect(screen.getByLabelText("Canvas renderer: WASM")).toBeDefined();

    const viewport = { x: 275, y: -140, scale: 0.125 };
    fireEvent.change(screen.getByLabelText("E2E viewport precondition"), {
      target: { value: JSON.stringify(viewport) },
    });
    await userEvent.setup().click(
      screen.getByRole("button", {
        name: "Prepare E2E scenario: empty",
      }),
    );
    expect(reset.request).toHaveBeenCalledWith({
      scenarioId: "empty",
      viewport,
      sessionStorage: "clear",
    });

    const status = screen.getByLabelText("E2E reset status");
    expect(status).toBeInstanceOf(HTMLInputElement);
    expect((status as HTMLInputElement).readOnly).toBe(true);
    expect(JSON.parse(status.getAttribute("value") ?? "")).toMatchObject({
      state: "ready",
      scenarioId: "empty",
      viewport,
      generation: 3,
      bootId: "boot-1",
      engineId: "engine-1",
    });
  });

  it("reads the viewport value written by WebDriver when preparation is activated immediately", () => {
    render(<E2EBridge />);

    const viewport = { x: 0, y: 0, scale: 192 };
    const control = screen.getByLabelText("E2E viewport precondition");
    expect(control).toBeInstanceOf(HTMLInputElement);
    (control as HTMLInputElement).value = JSON.stringify(viewport);

    fireEvent.click(
      screen.getByRole("button", {
        name: "Prepare E2E scenario: empty",
      }),
    );

    expect(reset.request).toHaveBeenCalledWith({
      scenarioId: "empty",
      viewport,
      sessionStorage: "clear",
    });
  });

  it("exposes preserve as an explicit scenario request instead of discarding it", async () => {
    render(<E2EBridge />);

    await userEvent.setup().click(
      screen.getByRole("button", {
        name: "Prepare E2E scenario preserving session storage: text-defaults",
      }),
    );

    expect(reset.request).toHaveBeenCalledWith({
      scenarioId: "text-defaults",
      viewport: { x: 0, y: 0, scale: 1 },
      sessionStorage: "preserve",
    });
  });

  it("reports Metal through the same bridge for a ready native renderer", () => {
    rendererKind.current = "native";
    useRendererStatusStore.getState().setRendererStatus({ kind: "ready" });

    render(<E2EBridge />);

    expect(screen.getByLabelText("Canvas renderer: Metal")).toBeDefined();
  });
});
