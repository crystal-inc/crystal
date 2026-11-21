import { buildTextDocFragment, createInstanceNode } from "@repo/engine/nodes";
import { componentLayerId } from "@repo/engine/scene";
import fc from "fast-check";
import {
  createNativeSceneResourceBundle,
  encodeNativeSceneSnapshot,
  hashNativeSceneResourceBundle,
} from "@repo/engine/serialization";
import {
  createStandaloneSceneGraph,
  createTestNode as createNode,
} from "@repo/engine/testing";
import { describe, expect, it } from "vitest";
import { WorkspaceDoc } from "../../src/design-document/WorkspaceDoc";
import { createWorkspaceFromNativeSnapshot, validateNativeSnapshotResourceClosure } from "../../src/snapshots/createWorkspaceFromNativeSnapshot";

describe("createWorkspaceFromNativeSnapshot", () => {
  it("uses an unpooled production ephemeral lifecycle", async () => {
    const [first, second] = await Promise.all([
      WorkspaceDoc.createEphemeral({ workspaceId: "same-ephemeral-id" }),
      WorkspaceDoc.createEphemeral({ workspaceId: "same-ephemeral-id" }),
    ]);

    expect(first).not.toBe(second);
    expect(first.hasPersistence()).toBe(false);
    expect(second.hasPersistence()).toBe(false);
    expect(first.getPages()).toHaveLength(1);
    expect(second.getPages()).toHaveLength(1);
    expect(first.undo.undoStackLength).toBe(0);
    expect(second.undo.undoStackLength).toBe(0);

    await first.destroy();
    await first.destroy();
    await second.destroy();
  });

  it("hydrates the bundle's program definitions into the workspace registry", async () => {
    const source = createStandaloneSceneGraph();
    const rect = createNode("rect");
    rect.id = "rect";
    rect.components.fills = {
      fills: [
        {
          paint: { type: "program", programId: "grain", inputs: { amount: 0.2 } },
          opacity: 1,
          visible: true,
        },
      ],
    };
    source.addNode(rect);
    const definition = {
      id: "grain",
      name: "Grain",
      role: "fill" as const,
      source: "half4 main(float2 p) { return half4(1); }",
      inputs: [
        { name: "amount", label: "Amount", type: "number" as const, min: 0, max: 1, default: 0.5 },
      ],
    };
    const resources = createNativeSceneResourceBundle({
      schemaVersion: 2,
      fonts: [],
      images: [],
      tokenSets: [],
      themes: [],
      themeGroups: [],
      activeThemes: [],
      programs: [definition],
    });

    const hydrated = await createWorkspaceFromNativeSnapshot(
      encodeNativeSceneSnapshot(source, ["rect"]),
      resources,
    );

    expect(hydrated.workspace.programs.get("grain")).toEqual(definition);
    expect(hydrated.workspace.programs.list()).toEqual([definition]);
    await hydrated.dispose();
  });

  it("decodes before writes, clones all state, and round-trips one isolated page exactly", async () => {
    const source = createStandaloneSceneGraph();
    const root = createNode("frame");
    root.id = "root";
    const child = createNode("rect");
    child.id = "child";
    child.parentId = root.id;
    source.addNode(root);
    source.addNode(child, root.id);
    const snapshot = encodeNativeSceneSnapshot(source, ["root"]);
    const resources = createNativeSceneResourceBundle({
      schemaVersion: 2,
      fonts: [
        {
          id: "font-1",
          family: "Inter",
          weight: 400,
          style: "normal",
          bytes: [1, 2, 3],
        },
      ],
      images: [
        {
          id: "image-1",
          mimeType: "image/png",
          width: 1,
          height: 1,
          bytes: [137, 80, 78, 71],
        },
      ],
      tokenSets: [
        {
          id: "set-1",
          name: "theme",
          tokens: {
            spacing: {
              name: "spacing",
              type: "dimension",
              value: { type: "dimension", source: "8px" },
            },
          },
        },
      ],
      themes: [],
      themeGroups: [],
      activeThemes: [],
    });
    const resourceHash = hashNativeSceneResourceBundle(resources);

    const hydrated = await createWorkspaceFromNativeSnapshot(
      snapshot,
      resources,
    );

    expect(hydrated.workspace.hasPersistence()).toBe(false);
    expect(hydrated.workspace.getPages()).toEqual([hydrated.page]);
    expect(
      encodeNativeSceneSnapshot(hydrated.page.sceneGraph, ["root"]),
    ).toEqual(snapshot);
    expect(hydrated.workspace.tokenStore.getSets().size).toBe(1);
    expect(
      hydrated.workspace.tokenStore.getTokenAtPath("set-1", "spacing"),
    ).toMatchObject({ kind: "Found" });
    expect(hydrated.workspace.getFont("font-1")).toEqual({
      id: "font-1",
      family: "Inter",
      weight: 400,
      italic: false,
      bytes: new Uint8Array([1, 2, 3]),
    });
    expect([...(hydrated.workspace.getImage("image-1") ?? [])]).toEqual([
      137, 80, 78, 71,
    ]);
    expect(hashNativeSceneResourceBundle(resources)).toBe(resourceHash);

    root.name = "mutated source";
    const firstFontRead = hydrated.workspace.getFont("font-1")!;
    firstFontRead.bytes[0] = 99;
    expect(hydrated.page.sceneGraph.getNode("root")?.name).not.toBe(
      "mutated source",
    );
    expect(hydrated.workspace.getFont("font-1")?.bytes[0]).toBe(1);

    await hydrated.dispose();
    await hydrated.dispose();
    source.destroy();
  });

  it("restores explicit Token Set order and manual fallback statuses", async () => {
    const source = createStandaloneSceneGraph();
    const root = createNode("frame");
    root.id = "root";
    source.addNode(root);
    const snapshot = encodeNativeSceneSnapshot(source, [root.id]);
    const resources = createNativeSceneResourceBundle({
      schemaVersion: 2,
      fonts: [],
      images: [],
      tokenSets: [
        { id: "base", name: "Base", tokens: {} },
        { id: "brand", name: "Brand", tokens: {} },
      ],
      tokenSetOrder: ["brand", "base"],
      tokenSetStatuses: {
        base: "reference-only",
        brand: "disabled",
      },
      themes: [],
      themeGroups: [],
      activeThemes: [],
    });

    const hydrated = await createWorkspaceFromNativeSnapshot(snapshot, resources);
    expect(hydrated.workspace.tokenStore.getSetOrder()).toEqual([
      "brand",
      "base",
    ]);
    expect(hydrated.workspace.tokenStore.getManualTokenSetStatus("base")).toBe(
      "reference-only",
    );
    expect(hydrated.workspace.tokenStore.getManualTokenSetStatus("brand")).toBe(
      "disabled",
    );
    await hydrated.dispose();
  });

  it("rejects a resource hash mismatch before creating an observable workspace", async () => {
    const source = createStandaloneSceneGraph();
    const root = createNode("rect");
    root.id = "root";
    source.addNode(root);
    const snapshot = encodeNativeSceneSnapshot(source, ["root"]);
    const resources = createNativeSceneResourceBundle({
      schemaVersion: 2,
      fonts: [],
      images: [],
      tokenSets: [],
      themes: [],
      themeGroups: [],
      activeThemes: [],
    });
    const tampered = structuredClone(resources) as unknown as {
      schemaVersion: number;
      fonts: Array<Record<string, unknown>>;
    } & Record<string, unknown>;
    tampered.schemaVersion = 2;
    tampered.fonts.push({
      id: "font-1",
      family: "Inter",
      weight: 400,
      style: "normal",
      bytes: [1],
      contentHash: "sha256:".padEnd(71, "0"),
    });

    await expect(
      createWorkspaceFromNativeSnapshot(snapshot, tampered),
    ).rejects.toThrow(/hash/i);
    source.destroy();
  });

  it("rejects a snapshot whose image references are absent from its resource bundle", async () => {
    const source = createStandaloneSceneGraph();
    const image = createNode("image");
    image.id = "image-node";
    image.components.image = { src: "missing-image", fit: "fill" };
    source.addNode(image);
    const snapshot = encodeNativeSceneSnapshot(source, [image.id]);
    const resources = createNativeSceneResourceBundle({
      schemaVersion: 2,
      fonts: [],
      images: [],
      tokenSets: [],
      themes: [],
      themeGroups: [],
      activeThemes: [],
    });

    await expect(
      createWorkspaceFromNativeSnapshot(snapshot, resources),
    ).rejects.toThrow(/missing.*image|image.*missing/i);
    source.destroy();
  });

  it("preserves exact snapshot closure and resource byte ownership for generated inputs", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.record({
            width: fc.integer({ min: 0, max: 10_000 }),
            height: fc.integer({ min: 0, max: 10_000 }),
            x: fc.integer({ min: -10_000, max: 10_000 }),
            y: fc.integer({ min: -10_000, max: 10_000 }),
          }),
          { minLength: 1, maxLength: 12 },
        ),
        fc.uint8Array({ minLength: 1, maxLength: 128 }),
        fc.uint8Array({ minLength: 1, maxLength: 128 }),
        async (geometry, fontBytes, imageBytes) => {
          const source = createStandaloneSceneGraph();
          geometry.forEach((entry, index) => {
            const type =
              index === 0
                ? "frame"
                : index % 4 === 2
                  ? "image"
                  : index % 4 === 3
                    ? "text"
                    : index % 4 === 0
                      ? "frame"
                      : "rect";
            const node = createNode(type);
            node.id = `node-${index}`;
            node.name = `Generated ${index}`;
            node.parentId = index === 0 ? null : "node-0";
            node.components.transform = {
              ...node.components.transform,
              ...entry,
            };
            if (type === "image") {
              node.components.image = {
                src: "image-generated",
                fit: "fill",
              };
            }
            if (type === "text") {
              node.components.text!.doc = buildTextDocFragment([
                {
                  runs: [
                    {
                      text: `Generated ${index}`,
                      marks: [
                        {
                          type: "fontFamily",
                          attrs: {
                            value: "Generated",
                            tokenRef: null,
                          },
                        },
                      ],
                    },
                  ],
                },
              ]);
            }
            source.addNode(node, node.parentId);
          });
          const rootIds = ["node-0"];
          const snapshot = encodeNativeSceneSnapshot(source, rootIds);
          const canonicalResources = createNativeSceneResourceBundle({
            schemaVersion: 2,
            fonts: [
              {
                id: "font-generated",
                family: "Generated",
                weight: 400,
                style: "normal",
                bytes: [...fontBytes],
              },
            ],
            images: [
              {
                id: "image-generated",
                mimeType: "image/png",
                width: 1,
                height: 1,
                bytes: [...imageBytes],
              },
            ],
            tokenSets: [],
            themes: [],
            themeGroups: [],
            activeThemes: [],
          });
          const mutableResources = structuredClone(canonicalResources);
          const hydrated = await createWorkspaceFromNativeSnapshot(
            snapshot,
            mutableResources,
          );
          try {
            expect(
              encodeNativeSceneSnapshot(hydrated.page.sceneGraph, rootIds),
            ).toEqual(snapshot);
            (mutableResources.fonts[0]!.bytes as unknown as number[])[0] = 255;
            (mutableResources.images[0]!.bytes as unknown as number[])[0] = 255;
            const fontRead = hydrated.workspace.getFont("font-generated")!;
            const imageRead = hydrated.workspace.getImage("image-generated")!;
            fontRead.bytes[0] = 0;
            imageRead[0] = 0;
            expect(hydrated.workspace.getFont("font-generated")?.bytes).toEqual(fontBytes);
            expect(hydrated.workspace.getImage("image-generated")).toEqual(
              imageBytes,
            );
          } finally {
            await hydrated.dispose();
            source.destroy();
          }
        },
      ),
      { numRuns: 20 },
    );
  });
});


it("requires image resources referenced only by a rich-text Fill", () => {
  const graph = createStandaloneSceneGraph();
  const node = createNode("text");
  node.components.text!.doc = buildTextDocFragment([{ runs: [{ text: "Image", marks: [{ type: "fills", attrs: { value: [{ paint: { type: "image", imageHash: "a".repeat(64), scaleMode: "fill" }, opacity: 1, visible: true }] } }] }] }]);
  graph.addNode(node);
  const resources = createNativeSceneResourceBundle({ schemaVersion: 2, fonts: [], images: [], tokenSets: [], themes: [], themeGroups: [], activeThemes: [] });
  expect(() => validateNativeSnapshotResourceClosure(graph, resources)).toThrow(`missing image "${'a'.repeat(64)}"`);
});

it("reads each text body once to check its images, Token marks and fonts", () => {
  const node = createNode("text");
  const fragment = buildTextDocFragment([{ runs: [{ text: "Hi", marks: [{ type: "fontFamily", attrs: { value: "Missing Sans" } }] }] }]);
  let reads = 0;
  const text = { ...node.components.text! };
  Object.defineProperty(text, "doc", { get: () => (reads++, fragment) });
  const counted = { ...node, components: { ...node.components, text } };
  const graph = { getAllNodes: () => new Map([[counted.id, counted]]) };
  const resources = createNativeSceneResourceBundle({ schemaVersion: 2, fonts: [], images: [], tokenSets: [], themes: [], themeGroups: [], activeThemes: [] });
  expect(() =>
    validateNativeSnapshotResourceClosure(graph as unknown as Parameters<typeof validateNativeSnapshotResourceClosure>[0], resources),
  ).toThrow('missing font "Missing Sans" 400 normal');
  expect(reads).toBe(1);
});


it("requires a snapshot's active override and tolerates an absent body once its source layer is gone", () => {
  const graph = createStandaloneSceneGraph();
  const set = createNode("frame");
  set.components.componentSet = { defaultVariantId: "v", variantAxes: [] };
  graph.addNode({ ...set, id: "s" });
  const variant = createNode("frame");
  variant.components.componentVariant = { coordinates: {} };
  graph.addNode({ ...variant, id: "v" }, "s");
  const id = componentLayerId("photo");
  const photo = createNode("image");
  photo.components.componentLayer = { id };
  photo.components.image = { src: "original", fit: "cover" };
  graph.addNode({ ...photo, id: "photo" }, "v");
  const instance = createInstanceNode({ componentSetId: "s", variantId: "v", transform: set.components.transform });
  instance.components.instanceOverrides = { properties: [{
    layerPath: [id],
    property: { kind: "component-field", component: "image", path: ["src"] },
    value: { kind: "value", value: "alternate" },
  }] };
  graph.addNode(instance);
  const resources = createNativeSceneResourceBundle({
    schemaVersion: 2, fonts: [], images: [{ id: "original", mimeType: "image/png", width: 1, height: 1, bytes: [1] }],
    tokenSets: [], themes: [], themeGroups: [], activeThemes: [],
  });
  try {
    expect(() => validateNativeSnapshotResourceClosure(graph, resources)).toThrow('missing image "alternate"');
    graph.removeNode("photo");
    expect(() => validateNativeSnapshotResourceClosure(graph, resources)).not.toThrow();
  } finally {
    graph.destroy();
  }
});
