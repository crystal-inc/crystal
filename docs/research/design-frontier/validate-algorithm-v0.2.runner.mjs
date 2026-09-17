import { readFileSync } from "node:fs";

import {
  deterministicErrorDetail,
  issue,
} from "./validate-algorithm-v0.2.core.mjs";
import {
  buildGraph,
  validateArrowLabels,
  validateAsyncRouter,
  validateBindings,
  validateCandidateEngine,
  validateContextEngine,
  validateDeadEnds,
  validateDecisionCommitEngine,
  validateDecisionGuards,
  validateIds,
  validateJoins,
  validateLoops,
  validateNoBypassToCommit,
  validateReachability,
  validateShapeOverlaps,
  validateUniqueCommitOwner,
} from "./validate-algorithm-v0.2.implementation.mjs";
import {
  algorithmManifestMalformedInputFinding,
  task6MalformedInputFinding,
} from "./validate-algorithm-v0.2.manifest-schema.mjs";
import { validateTask6Submachines } from "./validate-algorithm-v0.2.task6.mjs";
import { validateTask7Contracts } from "./validate-algorithm-v0.2.task7.mjs";
import {
  readTask8ScenarioInventory,
  runTask8ScenarioSuite,
} from "./validate-algorithm-v0.2.task8-scenarios.mjs";

export function run(scenePath, manifestPath) {
  let scene;
  let manifest;
  let graph;
  let issues;
  try {
    try {
      scene = readFileSync(scenePath, "utf8");
    } catch {
      issues = [
        issue("VALIDATOR_SCENE_IO_FAILURE", "scene file could not be read"),
      ];
    }
    if (!issues) {
      try {
        scene = JSON.parse(scene);
      } catch {
        issues = [
          issue("VALIDATOR_SCENE_JSON_INVALID", "scene JSON could not be parsed"),
        ];
      }
    }
    if (!issues && (
      !scene || scene.type !== "excalidraw" || !Array.isArray(scene.elements)
    )) {
      issues = [
        issue("VALIDATOR_SCENE_INPUT_MALFORMED", "scene.elements must be an array"),
      ];
    }
    if (!issues) {
      try {
        manifest = readFileSync(manifestPath, "utf8");
      } catch {
        issues = [
          issue(
            "VALIDATOR_MANIFEST_IO_FAILURE",
            "manifest file could not be read",
          ),
        ];
      }
    }
    if (!issues) {
      try {
        manifest = JSON.parse(manifest);
      } catch {
        issues = [
          issue(
            "VALIDATOR_MANIFEST_JSON_INVALID",
            "manifest JSON could not be parsed",
          ),
        ];
      }
    }
    if (!issues) {
      const malformedManifest = algorithmManifestMalformedInputFinding(manifest);
      if (malformedManifest) issues = [malformedManifest];
    }
    if (!issues) {
      graph = buildGraph(scene);
      const malformedTask6 = task6MalformedInputFinding(scene, graph, manifest);
      if (malformedTask6) {
        issues = [malformedTask6];
      } else {
        const baseIssues = [
          ...validateIds(graph, manifest),
          ...validateDecisionGuards(graph, manifest),
          ...validateAsyncRouter(graph, manifest),
          ...validateArrowLabels(graph),
          ...validateReachability(graph, manifest),
          ...validateDeadEnds(graph, manifest),
          ...validateUniqueCommitOwner(graph, manifest),
          ...validateJoins(graph, manifest),
          ...validateLoops(graph, manifest),
          ...validateBindings(scene),
          ...validateShapeOverlaps(scene),
          ...validateContextEngine(scene, graph, manifest),
          ...validateCandidateEngine(scene, graph, manifest),
          ...validateDecisionCommitEngine(scene, graph, manifest),
          ...validateNoBypassToCommit(graph, manifest),
          ...validateTask6Submachines(scene, graph, manifest),
          ...validateTask7Contracts(scene, graph, manifest),
        ];
        const task8Report = runTask8ScenarioSuite(
          scene,
          graph,
          manifest,
          readTask8ScenarioInventory(),
          {
            sharedRunnerContext: {
              kind: "TASK8_SHARED_RUNNER_CONTEXT",
              baseIssues,
            },
          },
        );
        issues = [...baseIssues, ...task8Report.findings];
      }
    }
  } catch (error) {
    issues = [
      issue(
        "VALIDATOR_INTERNAL_FAILURE",
        deterministicErrorDetail(error),
      ),
    ];
  }
  const report = {
    ok: false,
    nodes: graph?.nodes?.size ?? 0,
    edges: graph?.edges?.length ?? 0,
    issues: issues ?? [
      issue("VALIDATOR_INPUT_MALFORMED", "validator received no input"),
    ],
  };
  report.ok = report.issues.length === 0;
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  return report.ok ? 0 : 1;
}
