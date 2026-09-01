import type { BaseNode } from "@repo/engine/nodes";
import { describe, expect, it, vi } from "vitest";
import type {
  GeometryProjectionEnvironment,
  GeometryStage,
  TextMeasureContext,
} from "../../../src/geometry-projection";
import { layoutTextDoc } from "../../../src/shapes/text/layout";
import type { UnwrappedRun } from "../../../src/shapes/text/wrap";
import { makeFragmentFromSpec } from "./_fixtures";

function environment(calls: string[]): GeometryProjectionEnvironment {
  return Object.freeze({
    createMeasureContext: (): TextMeasureContext => {
      calls.push("measure");
      return {
        font: "",
        measureText: (text) => ({ width: text.length * 10 }),
      };
    },
    resolveFontCoverageFallback: (runs: readonly UnwrappedRun[]) => {
      calls.push("coverage");
      return [...runs];
    },
    segmentGraphemes: (text: string) => {
      calls.push(`segment:${text}`);
      return [...text].map((_, index) => index);
    },
    resolveAutoLayoutBaseline: (_node: BaseNode) => undefined,
    compareCodeUnits: (left: string, right: string) =>
      left < right ? -1 : left > right ? 1 : 0,
    createStages: (_explicit: GeometryProjectionEnvironment) =>
      [] as readonly GeometryStage[],
    textLayoutMetrics: {
      internFont: () => {
        throw new Error("textLayoutMetrics is not used by layoutTextDoc");
      },
      measureText: () => {
        throw new Error("textLayoutMetrics is not used by layoutTextDoc");
      },
    },
  });
}

describe("layoutTextDoc explicit environment", () => {
  it("threads its fresh metrics and segmentation through wrapping and ending truncation", () => {
    const calls: string[] = [];
    const fragment = makeFragmentFromSpec([
      {
        type: "paragraph",
        runs: [{ text: "ABCDE" }],
      },
    ]);
    const createElement = vi.fn(() => {
      throw new Error("ambient canvas reached");
    });
    vi.stubGlobal("document", { createElement });

    const result = layoutTextDoc(
      fragment,
      {
        boxWidth: 25,
        boxHeight: 20,
        autoResize: "fixed",
        verticalAlign: "top",
        textTruncation: "ending",
        maxLines: 1,
      },
      environment(calls),
    );

    expect(result.truncated).toBe(true);
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]?.runs.at(-1)?.text.endsWith("…")).toBe(true);
    expect(calls.filter((call) => call === "measure").length).toBeGreaterThan(2);
    expect(calls).toContain("coverage");
    expect(calls.some((call) => call.startsWith("segment:"))).toBe(true);
    expect(createElement).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
