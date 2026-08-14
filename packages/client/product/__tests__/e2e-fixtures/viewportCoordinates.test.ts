import { describe, expect, it } from "vitest";

import { surfaceViewportForVisibleCanvas } from "@/features/e2e-fixtures/viewportCoordinates";

describe("E2E visible-canvas viewport coordinates", () => {
  it("offsets logical pan into the full-window renderer surface", () => {
    expect(
      surfaceViewportForVisibleCanvas(
        { x: 40, y: 20, scale: 0.5 },
        { x: 240, y: 42, width: 948, height: 752 },
      ),
    ).toEqual({ x: 280, y: 62, scale: 0.5 });
  });
});
