import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/features/e2e-fixtures/editorProbe", () => ({
  buildE2EEditorProbeSnapshot: vi.fn(() => ({
    nodeCount: 0,
    nodes: [],
    selectedIds: [],
    editingNodeId: null,
    viewport: { x: 0, y: 0, scale: 1 },
    application: { innerWidth: 1200, innerHeight: 800 },
    stickyTextDefaults: null,
  })),
}));

import { E2EEditorProbe } from "@/features/e2e-fixtures/E2EEditorProbe";

afterEach(cleanup);

function generation(): number {
  const output = screen.getByLabelText("E2E editor probe");
  expect(output).toBeInstanceOf(HTMLInputElement);
  expect((output as HTMLInputElement).readOnly).toBe(true);
  return (
    JSON.parse(output.getAttribute("value") ?? "") as { generation: number }
  ).generation;
}

describe("E2EEditorProbe", () => {
  it("anchors refresh to the stable top edge during application-height changes", () => {
    render(<E2EEditorProbe />);

    const refresh = screen.getByRole("button", {
      name: "Refresh E2E editor probe",
    });
    expect(refresh.classList.contains("fixed")).toBe(true);
    expect(refresh.classList.contains("top-0")).toBe(true);
    expect(refresh.classList.contains("left-0")).toBe(true);
    expect(refresh.classList.contains("bottom-0")).toBe(false);
  });

  it("keeps native-readable value generations monotonic across remounts", async () => {
    const user = userEvent.setup();
    const firstMount = render(<E2EEditorProbe />);
    const initial = generation();

    await user.click(
      screen.getByRole("button", { name: "Refresh E2E editor probe" }),
    );
    const refreshed = generation();
    expect(refreshed).toBeGreaterThan(initial);

    firstMount.unmount();
    render(<E2EEditorProbe />);
    const remounted = generation();
    expect(remounted).toBeGreaterThan(refreshed);

    await user.click(
      screen.getByRole("button", { name: "Refresh E2E editor probe" }),
    );
    expect(generation()).toBeGreaterThan(remounted);
  });
});
