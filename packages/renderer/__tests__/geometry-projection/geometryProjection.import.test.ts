import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

it("imports and projects with an explicit runtime without constructing the ambient Intl segmenter", async () => {
  vi.resetModules();
  const forbiddenIntl = Object.create(globalThis.Intl) as typeof Intl;
  Object.defineProperty(forbiddenIntl, "Segmenter", {
    configurable: true,
    value: class ForbiddenAmbientSegmenter {
      constructor() {
        throw new Error("ambient Intl.Segmenter constructed");
      }
    },
  });
  vi.stubGlobal("Intl", forbiddenIntl);

  const publicApiImport = import("../../src/geometry-projection");
  await expect(publicApiImport).resolves.toMatchObject({
    projectSceneGeometry: expect.any(Function),
  });
  const publicApi = await publicApiImport;
  const [{ createNode, textSchema }, { createStandaloneSceneGraph }, yPm] =
    await Promise.all([
      import("@repo/engine/nodes"),
      import("@repo/engine/testing"),
      import("y-prosemirror"),
    ]);
  const graph = createStandaloneSceneGraph();
  const text = createNode("text", {
    transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
  });
  text.id = "explicit-text";
  graph.addNode(text);
  const doc = textSchema.nodes.doc!.create(null, [
    textSchema.nodes.paragraph!.create(null, [textSchema.text("AB")]),
  ]);
  yPm.prosemirrorJSONToYXmlFragment(
    textSchema,
    doc.toJSON(),
    graph.getNode(text.id)!.components.text!.doc,
  );

  const result = publicApi.projectSceneGeometry(graph, {
    allowedNodeIds: [text.id],
    maxPasses: 8,
    environment: {
      createMeasureContext: () => ({
        font: "",
        measureText: (value) => ({ width: value.length * 10 }),
      }),
      resolveFontCoverageFallback: (runs) => [...runs],
      segmentGraphemes(value) {
        const starts: number[] = [];
        let offset = 0;
        for (const grapheme of value) {
          starts.push(offset);
          offset += grapheme.length;
        }
        return starts;
      },
      resolveAutoLayoutBaseline: () => undefined,
      compareCodeUnits: (left, right) =>
        left < right ? -1 : left > right ? 1 : 0,
      createStages: publicApi.createDefaultGeometryStages,
      textLayoutMetrics: {
        internFont: () => 0,
        measureText: (request) => ({
          revision: request.revision,
          logicalSize: { width: 20, height: 12 },
          firstLine: { blockSize: 12, baselineFromTop: 10 },
          inkBounds: null,
        }),
      },
    },
  });

  expect(result.diagnostics).toEqual([]);
  expect(result.patches).toEqual([
    expect.objectContaining({
      nodeId: text.id,
      transform: expect.objectContaining({ width: 20 }),
    }),
  ]);
});
