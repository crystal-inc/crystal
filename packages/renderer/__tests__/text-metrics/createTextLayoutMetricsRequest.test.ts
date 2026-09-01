import { describe, expect, it } from "vitest";
import {
  encodeText,
  measureText as measureEncodedTextByteLength,
} from "../../src/render-core/delta/encodeSections";
import { flattenTextDoc } from "../../src/render-core/readback/flattenTextDoc";
import {
  createTextLayoutMetricsRequest,
  type CreateTextLayoutMetricsRequestInput,
} from "../../src/text-metrics/createTextLayoutMetricsRequest";
import { FixtureTextLayoutMetricsProvider } from "../../src/text-metrics/fixtureTextLayoutMetricsProvider";
import type { TextLayoutMetrics } from "../../src/text-metrics/types";
import {
  makeFragmentFromPlainText,
  makeFragmentFromSpec,
} from "../shapes/text/_fixtures";

/** A fresh, deterministic `(family, weight, italic) -> fontId` interner, keyed by first appearance. */
function createInterner(): (
  family: string,
  weight: number,
  italic: boolean,
) => number {
  const ids = new Map<string, number>();
  return (family, weight, italic) => {
    const key = `${family} ${weight} ${italic}`;
    let id = ids.get(key);
    if (id === undefined) {
      id = ids.size;
      ids.set(key, id);
    }
    return id;
  };
}

const BASE_TEXT: CreateTextLayoutMetricsRequestInput["text"] = {
  autoResize: "auto-both",
  verticalAlign: "top",
  textTruncation: "none",
  maxLines: null,
  doc: makeFragmentFromPlainText("Hello"),
};

function baseInput(
  overrides: Partial<CreateTextLayoutMetricsRequestInput> = {},
): CreateTextLayoutMetricsRequestInput {
  return {
    nodeId: "node-1",
    revision: 7,
    text: BASE_TEXT,
    boxWidth: 100,
    boxHeight: 50,
    internFont: createInterner(),
    ...overrides,
  };
}

describe("createTextLayoutMetricsRequest", () => {
  it.each([
    "fixed",
    "auto-height",
    "auto-width",
    "auto-both",
  ] as const)("carries the %s resize mode straight through", (autoResize) => {
    const request = createTextLayoutMetricsRequest(
      baseInput({ text: { ...BASE_TEXT, autoResize } }),
    );
    expect(request.autoResize).toBe(autoResize);
  });

  it("carries explicit width/height constraints and never a measured value", () => {
    const request = createTextLayoutMetricsRequest(
      baseInput({
        text: { ...BASE_TEXT, autoResize: "auto-both" },
        boxWidth: 320,
        boxHeight: 240,
      }),
    );

    expect(request.autoResize).toBe("auto-both");
    expect(request.boxWidth).toBe(320);
    expect(request.boxHeight).toBe(240);
    expect(request).not.toHaveProperty("measuredWidth");
    expect(request).not.toHaveProperty("resolvedFallbackFamily");
  });

  it("carries the identity fields (nodeId, revision) straight through", () => {
    const request = createTextLayoutMetricsRequest(
      baseInput({ nodeId: "abc-123", revision: 42 }),
    );
    expect(request.nodeId).toBe("abc-123");
    expect(request.revision).toBe(42);
  });

  it("carries the caret's typing style INSIDE the document, not beside it", () => {
    // The style of an empty paragraph reaches the provider as the style of the
    // synthesized zero-length run. There is deliberately no request field for
    // it: paint reads the same flattening, and a style that arrived by a route
    // paint cannot take is a style the two would disagree about.
    const style = {
      fontFamily: "Lobster",
      fontWeight: 700,
      italic: true,
      fontSize: 24,
      lineHeight: { unit: "px", value: 30 } as const,
    };
    const request = createTextLayoutMetricsRequest(
      baseInput({
        text: { ...BASE_TEXT, doc: makeFragmentFromPlainText("") },
        emptyParagraphStyle: style,
      }),
    );

    expect(request).not.toHaveProperty("emptyDocumentStyle");
    expect(request).not.toHaveProperty("emptyParagraphStyle");

    const plain = createTextLayoutMetricsRequest(
      baseInput({ text: { ...BASE_TEXT, doc: makeFragmentFromPlainText("") } }),
    );
    // Same empty document, different typing style ⇒ different bytes.
    expect([...request.document]).not.toEqual([...plain.document]);

    const flat = flattenTextDoc(
      { ...BASE_TEXT, doc: makeFragmentFromPlainText("") },
      createInterner(),
      style,
    );
    expect(flat.paragraphs[0]!.spans).toEqual([
      expect.objectContaining({
        text: "",
        fontSize: 24,
        fontWeight: 700,
        fontStyle: "italic",
        lineHeight: 30,
        lineHeightUnit: "px",
      }),
    ]);
  });

  it("returns a plain Uint8Array document with no extra measured fields on the request", () => {
    const request = createTextLayoutMetricsRequest(
      baseInput({
        text: {
          ...BASE_TEXT,
          doc: makeFragmentFromSpec([
            {
              type: "paragraph",
              runs: [
                {
                  text: "Hello",
                  marks: { fontSize: 32, fontFamily: "Roboto Mono" },
                },
              ],
            },
          ]),
        },
      }),
    );

    expect(request.document).toBeInstanceOf(Uint8Array);
    expect(request.document.byteLength).toBeGreaterThan(0);
    expect(Object.keys(request).sort()).toEqual(
      ["autoResize", "boxHeight", "boxWidth", "document", "nodeId", "revision"].sort(),
    );
  });

  it("encodes through the existing TEXT delta section encoder (byte-length matches encodeText directly)", () => {
    const text = {
      ...BASE_TEXT,
      doc: makeFragmentFromSpec([
        {
          type: "paragraph",
          runs: [{ text: "Hello", marks: { fontSize: 32 } }],
        },
      ]),
    };
    const internFont = createInterner();
    const request = createTextLayoutMetricsRequest(
      baseInput({ text, internFont }),
    );

    // Independently flatten + measure the SAME doc through the same encoder
    // functions the builder uses, with a fresh interner keyed the same way.
    const expectedFlat = flattenTextDoc(text, createInterner());
    const expectedByteLength = measureEncodedTextByteLength(expectedFlat);
    const expectedBuffer = new ArrayBuffer(expectedByteLength);
    encodeText(new DataView(expectedBuffer), 0, expectedFlat);

    expect(request.document.byteLength).toBe(expectedByteLength);
    expect([...request.document]).toEqual([...new Uint8Array(expectedBuffer)]);
  });

  it("produces a byte-identical document for identical input (deterministic encoding)", () => {
    const text = {
      ...BASE_TEXT,
      doc: makeFragmentFromSpec([
        {
          type: "paragraph",
          runs: [
            { text: "AB", marks: { fontSize: 20 } },
            { text: "CD", marks: { fontWeight: 700 } },
          ],
        },
        { type: "paragraph", runs: [{ text: "second line" }] },
      ]),
    };

    const first = createTextLayoutMetricsRequest(
      baseInput({
        text,
        boxWidth: 150,
        boxHeight: 75,
        internFont: createInterner(),
      }),
    );
    const second = createTextLayoutMetricsRequest(
      baseInput({
        text,
        boxWidth: 150,
        boxHeight: 75,
        internFont: createInterner(),
      }),
    );

    expect([...second.document]).toEqual([...first.document]);
    expect(second).toEqual(first);
  });

  it("produces a different document when the underlying text differs", () => {
    const first = createTextLayoutMetricsRequest(
      baseInput({ text: { ...BASE_TEXT, doc: makeFragmentFromPlainText("Hello") } }),
    );
    const second = createTextLayoutMetricsRequest(
      baseInput({ text: { ...BASE_TEXT, doc: makeFragmentFromPlainText("Goodbye") } }),
    );

    expect([...second.document]).not.toEqual([...first.document]);
  });
});

describe("FixtureTextLayoutMetricsProvider", () => {
  const metrics: TextLayoutMetrics = {
    revision: 3,
    logicalSize: { width: 42, height: 18 },
    firstLine: { blockSize: 18, baselineFromTop: 14 },
    inkBounds: null,
  };

  it("returns the exact registered metrics and records every request it saw — built with the provider's own internFont, per the seam's fontId contract", () => {
    const provider = new FixtureTextLayoutMetricsProvider();
    provider.register("node-a", 3, metrics);

    // `internFont` MUST come from the exact provider that will measure the
    // request (see `TextLayoutMetricsProvider`'s doc comment) — using
    // `provider.internFont` here, not an ad hoc local interner, is the
    // pattern every real caller (including Scene Geometry) is expected to
    // follow.
    const request = createTextLayoutMetricsRequest(
      baseInput({ nodeId: "node-a", revision: 3, internFont: provider.internFont }),
    );
    const result = provider.measureText(request);

    expect(result).toBe(metrics);
    expect(provider.requests).toEqual([request]);
  });

  it("throws on an unregistered nodeId:revision instead of estimating", () => {
    const provider = new FixtureTextLayoutMetricsProvider();
    const request = createTextLayoutMetricsRequest(
      baseInput({ nodeId: "node-b", revision: 5, internFont: provider.internFont }),
    );

    expect(() => provider.measureText(request)).toThrow(
      "Missing text metrics fixture for node-b:5",
    );
  });

  it("distinguishes revisions of the same node — a stale revision is still unregistered", () => {
    const provider = new FixtureTextLayoutMetricsProvider();
    provider.register("node-c", 1, metrics);

    const staleRequest = createTextLayoutMetricsRequest(
      baseInput({ nodeId: "node-c", revision: 2, internFont: provider.internFont }),
    );

    expect(() => provider.measureText(staleRequest)).toThrow(
      "Missing text metrics fixture for node-c:2",
    );
  });
});
