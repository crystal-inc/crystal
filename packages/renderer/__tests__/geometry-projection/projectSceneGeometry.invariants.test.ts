import { createTestNode as createNode } from "@repo/engine/testing";
import { createStandaloneSceneGraph } from "@repo/engine/testing";
import fc from "fast-check";
import { expect, it } from "vitest";
import {
  projectSceneGeometry,
  type GeometryProjectionEnvironment,
  type GeometryStage,
} from "../../src/geometry-projection";
import type { UnwrappedRun } from "../../src/shapes/text/wrap";

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

it("property: allowed-id permutations produce the same ordered patch sequence without graph writes", () => {
  fc.assert(
    fc.property(
      fc.uniqueArray(fc.stringMatching(/^[a-z]{1,5}$/), {
        minLength: 1,
        maxLength: 8,
      }),
      fc.array(fc.nat(), { minLength: 1, maxLength: 16 }),
      (ids, hints) => {
        const graph = createStandaloneSceneGraph();
        for (const id of ids) {
          const node = createNode("rect", {
            transform: { x: 0, y: 0, width: 10, height: 10 },
          });
          node.id = id;
          graph.addNode(node);
        }
        const stage: GeometryStage = {
          name: "canonical-width",
          project({ baseRead }) {
            return new Map(ids.map((id) => {
              const transform = baseRead.getNode(id)!.components.transform;
              return [id, { transform: { ...transform, width: 20 } }] as const;
            }));
          },
        };
        const environment: GeometryProjectionEnvironment = Object.freeze({
          createMeasureContext: () => ({
            font: "",
            measureText: (text: string) => ({ width: text.length }),
          }),
          resolveFontCoverageFallback: (runs: readonly UnwrappedRun[]) => [
            ...runs,
          ],
          segmentGraphemes: (text: string) => [...text].map((_, index) => index),
          resolveAutoLayoutBaseline: () => undefined,
          compareCodeUnits,
          createStages: () => [stage],
          textLayoutMetrics: {
            internFont: () => {
              throw new Error("textLayoutMetrics is not used by this stage");
            },
            measureText: () => {
              throw new Error("textLayoutMetrics is not used by this stage");
            },
          },
        });
        const permutation = [...ids].sort((left, right) => {
          const leftHint = hints[ids.indexOf(left)] ?? 0;
          const rightHint = hints[ids.indexOf(right)] ?? 0;
          return leftHint - rightHint || compareCodeUnits(left, right);
        });

        const first = projectSceneGeometry(graph, {
          environment,
          allowedNodeIds: ids,
          maxPasses: 2,
        });
        const second = projectSceneGeometry(graph, {
          environment,
          allowedNodeIds: permutation,
          maxPasses: 2,
        });

        expect(second).toEqual(first);
        expect(first.patches.map((patch) => patch.nodeId)).toEqual(
          [...ids].sort(compareCodeUnits),
        );
        for (const id of ids) {
          expect(graph.getNode(id)?.components.transform.width).toBe(10);
        }
      },
    ),
    { numRuns: 100 },
  );
});
