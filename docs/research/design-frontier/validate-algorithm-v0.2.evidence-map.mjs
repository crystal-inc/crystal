#!/usr/bin/env node

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { buildGraph } from "./validate-algorithm-v0.2.implementation.mjs";
import { algorithmManifestMalformedInputFinding } from "./validate-algorithm-v0.2.manifest-schema.mjs";
import {
  TASK7_MANIFEST_CONTRACT,
  TASK7_ORACLE,
} from "./validate-algorithm-v0.2.task7-oracle.mjs";
import { validateTask7Contracts } from "./validate-algorithm-v0.2.task7.mjs";

const MODULE_DIR = dirname(fileURLToPath(import.meta.url));

export const DEFAULT_INPUT_PATHS = Object.freeze({
  scene: resolve(MODULE_DIR, "frontier-design-agent-executable-algorithm-v0.2.excalidraw"),
  manifest: resolve(MODULE_DIR, "algorithm-v0.2-graph-manifest.json"),
  evidenceLedger: resolve(MODULE_DIR, "05-evidence-ledger.csv"),
  decisionRegister: resolve(MODULE_DIR, "26-decision-register.md"),
  sourceRegistry: resolve(MODULE_DIR, "04-source-registry.csv"),
  contradictions: resolve(MODULE_DIR, "06-contradictions.md"),
  redTeam: resolve(MODULE_DIR, "30-red-team-and-falsification.md"),
  catalog: resolve(MODULE_DIR, "algorithm-v0.2-human-readable-node-catalog.md"),
  spec: resolve(MODULE_DIR, "../../superpowers/specs/2026-08-24-design-agent-algorithm-v0.2-design.md"),
  plan: resolve(MODULE_DIR, "../../superpowers/plans/2026-08-24-design-agent-algorithm-v0.2.md"),
  task7Brief: resolve(
    MODULE_DIR,
    "../../../.superpowers/sdd/2026-08-24-design-agent-algorithm-v0.2/task-7-brief.md",
  ),
  task7Oracle: resolve(MODULE_DIR, "validate-algorithm-v0.2.task7-oracle.mjs"),
});

export const DEFAULT_EVIDENCE_MAP_PATH = resolve(
  MODULE_DIR,
  "algorithm-v0.2-evidence-map.json",
);

export const DEFAULT_EVIDENCE_MAP_REPORT_PATH = resolve(
  MODULE_DIR,
  "algorithm-v0.2-evidence-map-report.md",
);

const SUPPORTED_GROUP_RULES = Object.freeze([
  "SELF_SEMANTIC_NODE",
  "BOUND_NODE_LABEL",
  "BOUND_ARROW_SOURCE",
  "BOUND_ARROW_LABEL_SOURCE",
  "EXPLICIT_FREE_TEXT_OWNER",
]);

const ARTIFACT_NAME = "algorithm-v0.2-evidence-map";
const ARTIFACT_DESCRIPTION =
  "Resolved diagram element → semantic owner → decision/contract → claim → source/contradiction/red-team/reversal trace.";

const TOP_LEVEL_FIELDS = Object.freeze([
  "schemaVersion",
  "artifact",
  "description",
  "supportedGroupRules",
  "inputHashes",
  "task7Oracle",
  "researchRegistry",
  "rowsSha256",
  "coverage",
  "rows",
]);

const ROW_FIELDS = Object.freeze([
  "elementId",
  "elementType",
  "semanticOwner",
  "module",
  "role",
  "groupRule",
  "traceKind",
  "decisionRefs",
  "claimRefs",
  "sourceRefs",
  "contradictionRefs",
  "redTeamRefs",
  "rationale",
  "reversalCondition",
]);

const TASK7_ORACLE_FIELDS = Object.freeze([
  "briefSha256",
  "briefFileSha256",
  "manifestContractSchemaVersion",
  "manifestContractSha256",
  "oracleFileSha256",
]);

const RESEARCH_REGISTRY_FIELDS = Object.freeze([
  "claimCount",
  "sourceCount",
  "contradictionCount",
]);

const FROZEN_INPUT_HASHES = Object.freeze({
  scene: "sha256:e9893b965d1617a7eef897552a2855cf0b8fe75d59fcdd2a526765b85e36e364",
  manifest: "sha256:49e1afed4eeded3cf573e238d4284674db6a887dc4b0adc8041c7ba1b0aef1e7",
  evidenceLedger: "sha256:879f175c48445466f77d213504f119fa8734dcd9cd362df7a6a1f52ee8e2a809",
  decisionRegister: "sha256:f8f89be8f98441f68e3516e3bbec8b2d5f1eafd21404384a970528920c90234f",
  sourceRegistry: "sha256:40488c64affc6f1fc7ceb4cb4c0a7069183d3a6debc7ab655306a0fcbfd00965",
  contradictions: "sha256:07f060287b85f2a9e13c018f06a229ba001bb9329ac5fff2e338b5e9a1f6ed65",
  redTeam: "sha256:a9938f75ef25f4404849a9a33e73a1193291ac755e40ca411a84283a75a7e908",
  catalog: "sha256:4ad144deaed4a6c562445f7745cb57e2cf6f4501430508c78610b2479d1fd6eb",
  spec: "sha256:7938e1a84b3acd0ac85abec0ad0008d054e9fa1bfa4d879ac0535ff6c7613257",
  plan: "sha256:d330f90bff44bf32335cc85a6864e91a824687db52ea94cce7837c64265754c5",
  task7Brief: "sha256:297f31741c9eae049750d770c9ac1b6a89efa839df44d695ab3ce6b18a7dcc16",
  task7Oracle: "sha256:1ccbc7f1865d06985c3d348deb4a783c55794eccd6bdb1f7e864e3642aa73805",
});

const TASK7_BRIEF_SHA256 =
  "sha256:297f31741c9eae049750d770c9ac1b6a89efa839df44d695ab3ce6b18a7dcc16";
const TASK7_MANIFEST_CONTRACT_SCHEMA_VERSION = "task7-contracts-v9";
const TASK7_MANIFEST_CONTRACT_SHA256 =
  "sha256:f6ffcccd7ba3f1a79247eacac9008c1f49422e0aaa6f6f2cec064c2c7995cba8";
const EXPECTED_CLAIM_IDS = Object.freeze(
  Array.from({ length: 72 }, (_, index) => `C${String(index + 1).padStart(4, "0")}`),
);
const EXPECTED_SOURCE_IDS = Object.freeze(
  Array.from({ length: 77 }, (_, index) => `S${String(index + 1).padStart(4, "0")}`),
);
const EXPECTED_CONTRADICTION_IDS = Object.freeze(
  Array.from({ length: 14 }, (_, index) => `CT-${String(index + 1).padStart(3, "0")}`),
);
const validatedManifestInputs = new Set();

const FREE_TEXT_OWNERS = Object.freeze({
  alg2_title: "alg2_title",
  alg2_zone_orchestrator_label: "alg2_zone_orchestrator",
  alg2_zone_context_label: "alg2_zone_context",
  alg2_zone_candidate_label: "alg2_zone_candidate",
  alg2_zone_decision_label: "alg2_zone_decision",
  alg2_zone_contracts_label: "alg2_zone_contracts",
  alg2_async_title: "alg2_async_router",
  alg2_mm_header_text: "alg2_mm_start",
  alg2_rb_header_text: "alg2_rb_start",
  alg2_brf_header_text: "alg2_brf_start",
  alg2_brr_header_text: "alg2_brr_start",
});

const EMPIRICAL_PROFILES = Object.freeze([
  {
    pattern: /^alg2_m_authorize$/,
    decisionRefs: ["DR-20"],
    claimRefs: ["C0029"],
  },
  {
    pattern: /^alg2_m_intent$/,
    decisionRefs: ["DR-03"],
    claimRefs: ["C0011", "C0042"],
  },
  {
    pattern: /^alg2_a_(?:n07|n08|n09|n10|n11|n12|n14|n15|authority_gate|d19|n37|n38|d43)$/,
    decisionRefs: ["DR-08"],
    claimRefs: ["C0006", "C0045"],
  },
  {
    pattern: /^alg2_a_(?:d22|n23|n24|n25|n26|n27|n28|n29|n30|d31|formalization_authority_gate|d33|n32|n34|n35|n36)$/,
    decisionRefs: ["DR-09", "DR-23"],
    claimRefs: ["C0001", "C0007"],
  },
  {
    pattern: /^alg2_a_(?:creative_classify|creative_scope|pre_reference_direction|near_refs|far_refs|reference_extract|similarity_gate|transform_log|creative_evidence|creative_context)$/,
    decisionRefs: ["DR-04", "DR-21"],
    claimRefs: ["C0036", "C0038"],
  },
  {
    pattern: /^alg2_a_taste_modalities$/,
    decisionRefs: ["DR-05"],
    claimRefs: ["C0023", "C0031"],
  },
  {
    pattern: /^alg2_a_design_debt$/,
    empirical: false,
    decisionRefs: ["DR-08", "DR-09"],
    claimRefs: [],
    rationale:
      "RT-12 identifies a logic-only risk that current-artifact consistency can preserve design debt; no evidence-ledger claim directly validates when quality/debt should override consistency.",
    reversalCondition:
      "Invalidate this trace if the frozen separation between consistency and quality/debt changes, or if direct evidence establishes a validated debt threshold and is added to the evidence ledger. Promote it to EMPIRICAL only when that evidence directly supports this exact assessment contract.",
  },
  {
    pattern: /^alg2_a_ds_available$/,
    decisionRefs: ["DR-08"],
    claimRefs: ["C0006", "C0045"],
  },
  {
    pattern: /^alg2_a_no_existing_ds$/,
    decisionRefs: ["DR-09"],
    claimRefs: ["C0001", "C0007"],
  },
  {
    pattern: /^alg2_a_greenfield_seed$/,
    decisionRefs: ["DR-06"],
    claimRefs: ["C0040", "C0041"],
  },
  {
    pattern: /^alg2_b_(?:strategy|strategy_direct|strategy_hier|strategy_repair|strategy_ask|strategy_abstain|plan_build)$/,
    decisionRefs: ["DR-06", "DR-12", "DR-22"],
    claimRefs: ["C0027", "C0043"],
  },
  {
    pattern: /^alg2_b_(?:strategy_portfolio|portfolio_create|differentiation|viability|recombine|shortlist)$/,
    decisionRefs: ["DR-07"],
    claimRefs: ["C0040", "C0041"],
  },
  {
    pattern: /^alg2_b_egress$/,
    decisionRefs: ["DR-20", "DR-21"],
    claimRefs: ["C0028", "C0030"],
  },
  {
    pattern: /^alg2_b_(?:compile_ast|compile_contracts|compile_identity|compile_sets|compile_ops|compile_finalize|compiler_result)$/,
    decisionRefs: ["DR-10"],
    claimRefs: ["C0018", "C0053"],
  },
  {
    pattern: /^alg2_b_(?:branch_contract|collision|apply|group_validation|dependency_release)$/,
    decisionRefs: ["DR-10", "DR-11", "DR-19"],
    claimRefs: ["C0024", "C0025"],
  },
  {
    pattern: /^alg2_b_(?:semantic_checkpoint|stream_event|ack_gate|durable_ack|replay|snapshot_sync|last_stable|reconnect)$/,
    decisionRefs: ["DR-15"],
    claimRefs: ["C0024", "C0026"],
  },
  {
    pattern: /^alg2_b_cost_settle$/,
    empirical: false,
    decisionRefs: ["DR-12", "DR-22"],
    claimRefs: [],
    rationale:
      "No evidence-ledger claim directly validates this exact cost settlement mechanism; it operationalizes DR-12 and DR-22 as a mechanical budget-accounting contract.",
    reversalCondition:
      "Invalidate this trace if alg2_b_cost_settle no longer settles actual cost and releases unused or failed reservations before result freeze, or if its reservation/reconciliation adjacency changes. Promote it to EMPIRICAL only if direct evidence for this exact settlement mechanism is added to the decision-register spine.",
  },
  {
    pattern: /^alg2_c_(?:required_constructs|test_matrix|evaluator_registry|validation_dag|v_schema_type|v_patch_operation|v_graph_identity|v_authority_policy|v_token_contracts|v_component_contracts|v_flow_task|v_layout_solve|v_geometry_preservation|v_responsive_robustness|v_machine_a11y|v_manual_requirements|v_regression_fidelity|validation_barrier|coverage|ev010|ev020|review_requirement|ev030|eligibility|cardinality|pareto|pairwise)$/,
    decisionRefs: ["DR-01", "DR-17"],
    claimRefs: ["C0033", "C0056", "C0057"],
  },
  {
    pattern: /^alg2_c_(?:repair_eligibility|repair_minimal|repair_child|rp050|repair_compare)$/,
    decisionRefs: ["DR-14", "DR-22"],
    claimRefs: ["C0019", "C0022"],
  },
  {
    pattern: /^alg2_c_(?:selection_binding|preview_payload|preview_command|partial_closure)$/,
    decisionRefs: ["DR-11", "DR-15"],
    claimRefs: ["C0024", "C0026"],
  },
  {
    pattern: /^alg2_c_(?:approval_requirements|approval_request|approval_command|ap_gate)$/,
    decisionRefs: ["DR-20"],
    claimRefs: ["C0029"],
  },
  {
    pattern: /^alg2_c_(?:cm000|cm020|cm030|cm040|cm090|cm100|safe_rebase|conflict_workspace|permit_lookup|persistence|transaction_lookup|read_after_write|reconciliation)$/,
    decisionRefs: ["DR-11", "DR-19"],
    claimRefs: ["C0024", "C0025"],
  },
]);

const MODULE_PRIMARY_DECISION = Object.freeze({
  M: ["DR-12"],
  A: ["DR-08"],
  B: ["DR-10"],
  C: ["DR-11"],
  MM: ["DR-16"],
  RB: ["DR-11"],
  BRF: ["DR-18"],
  BRR: ["DR-18"],
  CONTRACTS: [],
  SCOPE: [],
});

function hashBytes(value) {
  return `sha256:${createHash("sha256").update(value).digest("hex")}`;
}

function hashFile(path) {
  return hashBytes(readFileSync(path));
}

function stableSort(values) {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right));
}

function sortedCountObject(values) {
  const counts = new Map();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return Object.fromEntries([...counts].sort(([left], [right]) => left.localeCompare(right)));
}

function equalJson(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character === '"' && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
      } else {
        field += character;
      }
    } else if (character === '"') {
      quoted = true;
    } else if (character === ",") {
      row.push(field);
      field = "";
    } else if (character === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (character !== "\r") {
      field += character;
    }
  }
  if (quoted) throw new Error("unterminated quoted CSV field");
  if (row.length > 0 || field.length > 0) {
    row.push(field);
    rows.push(row);
  }
  const nonemptyRows = rows.filter((cells) => cells.some((cell) => cell.length > 0));
  const [header, ...dataRows] = nonemptyRows;
  if (!header) return [];
  return dataRows.map((cells, rowIndex) => {
    if (cells.length !== header.length) {
      throw new Error(`CSV row ${rowIndex + 2} has ${cells.length} fields; expected ${header.length}`);
    }
    return Object.fromEntries(header.map((name, index) => [name, cells[index]]));
  });
}

function parseClaimReferences(text) {
  const claims = [];
  const matcher = /C(\d{4})(?:\s*[–-]\s*C?(\d{4}))?/g;
  for (const match of text.matchAll(matcher)) {
    const start = Number(match[1]);
    const end = match[2] ? Number(match[2]) : start;
    if (end < start || end - start > 1_000) continue;
    for (let claim = start; claim <= end; claim += 1) {
      claims.push(`C${String(claim).padStart(4, "0")}`);
    }
  }
  return stableSort(claims);
}

function parseDecisionReferences(text) {
  const decisions = [];
  const matcher = /\bDR-(\d{2})(?:(?:\/|–|-)(?:DR-)?\d{2})*/g;
  for (const match of text.matchAll(matcher)) {
    const token = match[0];
    let previous = Number(match[1]);
    decisions.push(`DR-${String(previous).padStart(2, "0")}`);
    const suffixMatcher = /(\/|–|-)(?:DR-)?(\d{2})/g;
    for (const suffix of token.slice(`DR-${match[1]}`.length).matchAll(suffixMatcher)) {
      const separator = suffix[1];
      const current = Number(suffix[2]);
      if ((separator === "–" || separator === "-") && current >= previous) {
        for (let value = previous + 1; value <= current; value += 1) {
          decisions.push(`DR-${String(value).padStart(2, "0")}`);
        }
      } else {
        decisions.push(`DR-${String(current).padStart(2, "0")}`);
      }
      previous = current;
    }
  }
  return stableSort(decisions);
}

function parseDecisionClaimSpine(decisionRegister) {
  const heading = "### Claim spine decyzji";
  const start = decisionRegister.indexOf(heading);
  if (start === -1) throw new Error("decision-register claim spine missing");
  const afterHeading = decisionRegister.slice(start + heading.length);
  const endMatch = /\n##\s/.exec(afterHeading);
  const table = endMatch ? afterHeading.slice(0, endMatch.index) : afterHeading;
  const result = new Map();
  for (const line of table.split("\n")) {
    if (!line.startsWith("| DR-")) continue;
    const cells = line.slice(1, -1).split("|").map((cell) => cell.trim());
    if (cells.length < 2) continue;
    const decisions = parseDecisionReferences(cells[0]);
    const claims = parseClaimReferences(cells[1]);
    for (const decision of decisions) result.set(decision, claims);
  }
  return result;
}

function parseDecisionContradictions(decisionRegister) {
  const result = new Map();
  const sections = decisionRegister.split(/^###\s+/m).slice(1);
  for (const section of sections) {
    const [heading] = section.split("\n", 1);
    if (!heading.startsWith("DR-")) continue;
    const decisions = parseDecisionReferences(heading);
    const refs = stableSort(section.match(/\bCT-\d{3}\b/g) ?? []);
    for (const decision of decisions) {
      result.set(decision, stableSort([...(result.get(decision) ?? []), ...refs]));
    }
  }
  return result;
}

function parseDecisionRedTeamRefs(redTeam) {
  const result = new Map();
  const sections = redTeam.split(/^###\s+/m).slice(1);
  for (const section of sections) {
    const headingMatch = /^(RT-\d{2})\b/.exec(section);
    if (!headingMatch) continue;
    const rtRef = headingMatch[1];
    for (const decision of parseDecisionReferences(section)) {
      result.set(decision, stableSort([...(result.get(decision) ?? []), rtRef]));
    }
  }
  return result;
}

function recordByUniqueKey(rows, key, registryName) {
  const result = new Map();
  for (const row of rows) {
    const id = row[key];
    if (!id) throw new Error(`${registryName} row has no ${key}`);
    if (result.has(id)) throw new Error(`${registryName} contains duplicate ${id}`);
    result.set(id, row);
  }
  return result;
}

function validateExactRegistry(actualIds, expectedIds, registryName) {
  const actual = new Set(actualIds);
  const expected = new Set(expectedIds);
  const missing = expectedIds.filter((id) => !actual.has(id));
  const unexpected = stableSort([...actual].filter((id) => !expected.has(id)));
  if (missing.length > 0 || unexpected.length > 0 || actual.size !== expected.size) {
    throw new Error(
      `${registryName} inventory mismatch: missing ${missing.join(",") || "none"}; unexpected ${unexpected.join(",") || "none"}`,
    );
  }
}

function validateResearchRegistries(claims, sources, contradictionRefs) {
  validateExactRegistry(claims.keys(), EXPECTED_CLAIM_IDS, "claim registry");
  validateExactRegistry(sources.keys(), EXPECTED_SOURCE_IDS, "source registry");
  validateExactRegistry(
    contradictionRefs,
    EXPECTED_CONTRADICTION_IDS,
    "contradiction registry",
  );
  for (const [claimId, claim] of claims) {
    const sourceIds = typeof claim.source_ids === "string"
      ? claim.source_ids.split(";").map((sourceId) => sourceId.trim()).filter(Boolean)
      : [];
    if (sourceIds.length === 0) {
      throw new Error(`evidence ledger ${claimId} has no source lineage`);
    }
    if (new Set(sourceIds).size !== sourceIds.length) {
      throw new Error(`evidence ledger ${claimId} has duplicate source lineage`);
    }
    const unknownSource = sourceIds.find((sourceId) => !sources.has(sourceId));
    if (unknownSource) {
      throw new Error(`evidence ledger ${claimId} references unknown source ${unknownSource}`);
    }
  }
}

function validateManifestAndTask7Oracle(scene, manifest, inputHashes) {
  const cacheKey =
    `${inputHashes.scene}:${inputHashes.manifest}:${inputHashes.task7Brief}:${inputHashes.task7Oracle}`;
  if (validatedManifestInputs.has(cacheKey)) return;
  const malformedManifest = algorithmManifestMalformedInputFinding(manifest);
  if (malformedManifest) {
    throw new Error(`manifest input malformed: ${malformedManifest.detail}`);
  }
  if (`sha256:${TASK7_ORACLE.briefSha256}` !== TASK7_BRIEF_SHA256) {
    throw new Error("Task 7 oracle-declared brief SHA mismatch");
  }
  if (inputHashes.task7Brief !== TASK7_BRIEF_SHA256) {
    throw new Error(
      `Task 7 physical brief SHA mismatch: ${inputHashes.task7Brief}/${TASK7_BRIEF_SHA256}`,
    );
  }
  if (TASK7_MANIFEST_CONTRACT.schemaVersion !== TASK7_MANIFEST_CONTRACT_SCHEMA_VERSION) {
    throw new Error(
      `Task 7 manifest contract schema mismatch: ${TASK7_MANIFEST_CONTRACT.schemaVersion}/${TASK7_MANIFEST_CONTRACT_SCHEMA_VERSION}`,
    );
  }
  if (hashBytes(JSON.stringify(TASK7_MANIFEST_CONTRACT)) !== TASK7_MANIFEST_CONTRACT_SHA256) {
    throw new Error("Task 7 manifest contract oracle SHA mismatch");
  }
  const task7Issues = validateTask7Contracts(scene, buildGraph(scene), manifest);
  if (task7Issues.length > 0) {
    throw new Error(
      `Task 7 manifest/scene mismatch: ${task7Issues[0].code}:${task7Issues[0].detail}`,
    );
  }
  validatedManifestInputs.add(cacheKey);
}

function loadContext(inputPaths = DEFAULT_INPUT_PATHS, { allowStaleInputs = false } = {}) {
  const paths = { ...DEFAULT_INPUT_PATHS, ...inputPaths };
  const buffers = Object.fromEntries(
    Object.entries(paths).map(([name, path]) => [name, readFileSync(path)]),
  );
  const inputHashes = Object.fromEntries(
    Object.keys(DEFAULT_INPUT_PATHS).map((name) => [name, hashBytes(buffers[name])]),
  );
  const texts = Object.fromEntries(
    Object.entries(buffers).map(([name, buffer]) => [name, buffer.toString("utf8")]),
  );
  const scene = JSON.parse(texts.scene);
  const manifest = JSON.parse(texts.manifest);
  if (!Array.isArray(scene.elements)) throw new Error("scene.elements must be an array");
  const elementsById = new Map();
  for (const element of scene.elements) {
    if (!element?.id || elementsById.has(element.id)) {
      throw new Error(`scene element ID missing or duplicated: ${element?.id ?? "<missing>"}`);
    }
    elementsById.set(element.id, element);
  }
  validateSemanticOwnerGraph(scene.elements, elementsById);
  validateManifestAndTask7Oracle(scene, manifest, inputHashes);
  const claims = recordByUniqueKey(parseCsv(texts.evidenceLedger), "claim_id", "evidence ledger");
  const sources = recordByUniqueKey(parseCsv(texts.sourceRegistry), "source_id", "source registry");
  const decisions = new Set(texts.decisionRegister.match(/\bDR-\d{2}\b/g) ?? []);
  const contradictionHeadings = texts.contradictions.match(/^##\s+(CT-\d{3})\b/gm)?.map(
    (heading) => /CT-\d{3}/.exec(heading)[0],
  ) ?? [];
  const contradictionRefs = new Set(contradictionHeadings);
  if (contradictionRefs.size !== contradictionHeadings.length) {
    throw new Error("contradiction registry contains duplicate IDs");
  }
  const redTeamRefs = new Set(texts.redTeam.match(/^###\s+(RT-\d{2})\b/gm)?.map(
    (heading) => /RT-\d{2}/.exec(heading)[0],
  ) ?? []);
  validateResearchRegistries(claims, sources, contradictionRefs);
  if (!allowStaleInputs) {
    for (const [name, frozenHash] of Object.entries(FROZEN_INPUT_HASHES)) {
      if (inputHashes[name] !== frozenHash) {
        throw new Error(`frozen input ${name} is stale: ${inputHashes[name]}/${frozenHash}`);
      }
    }
  }
  const catalogOwnerIds = new Set(
    [...texts.catalog.matchAll(/^###\s+HR-\d+\s+·\s+`([^`]+)`/gm)].map((match) => match[1]),
  );
  return {
    paths,
    buffers,
    inputHashes,
    texts,
    scene,
    manifest,
    elementsById,
    claims,
    sources,
    decisions,
    contradictionRefs,
    redTeamRefs,
    catalogOwnerIds,
    decisionClaims: parseDecisionClaimSpine(texts.decisionRegister),
    decisionContradictions: parseDecisionContradictions(texts.decisionRegister),
    decisionRedTeamRefs: parseDecisionRedTeamRefs(texts.redTeam),
  };
}

function moduleForOwner(ownerId) {
  if (ownerId === "alg2_title") return "SCOPE";
  if (/^alg2_zone_orchestrator$/.test(ownerId)) return "M";
  if (/^alg2_zone_context$/.test(ownerId)) return "A";
  if (/^alg2_zone_candidate$/.test(ownerId)) return "B";
  if (/^alg2_zone_decision$/.test(ownerId)) return "C";
  if (/^alg2_zone_contracts$/.test(ownerId)) return "CONTRACTS";
  if (/^alg2_(?:m|async|cmd|run)_/.test(ownerId)) return "M";
  if (/^alg2_a_/.test(ownerId)) return "A";
  if (/^alg2_b_/.test(ownerId)) return "B";
  if (/^alg2_c_/.test(ownerId)) return "C";
  if (/^alg2_mm_/.test(ownerId)) return "MM";
  if (/^alg2_rb_/.test(ownerId)) return "RB";
  if (/^alg2_brf_/.test(ownerId)) return "BRF";
  if (/^alg2_brr_/.test(ownerId)) return "BRR";
  if (/^alg2_(?:contract_|invariants|observability)/.test(ownerId)) return "CONTRACTS";
  throw new Error(`cannot derive module for semantic owner ${ownerId}`);
}

function isPassiveCard(id) {
  return /^alg2_(?:contract_|invariants$|observability$|run_status_contract$|run_outcome_contract$)/.test(id);
}

function roleForNode(id) {
  if (/^alg2_zone_/.test(id)) return "zone";
  if (isPassiveCard(id)) return "passive-card";
  return "semantic-node";
}

function resolveSemanticOwner(ownerId, elementsById, trail = []) {
  if (trail.includes(ownerId)) {
    throw new Error(`semantic owner cycle: ${[...trail, ownerId].join(" -> ")}`);
  }
  const element = elementsById.get(ownerId);
  if (!element) throw new Error(`semantic owner reference is dangling: ${ownerId}`);
  const nextTrail = [...trail, ownerId];
  if (["rectangle", "diamond", "ellipse"].includes(element.type)) return element.id;
  if (element.type === "arrow") {
    const sourceId = element.startBinding?.elementId;
    if (!sourceId) throw new Error(`arrow ${element.id} has no semantic owner source`);
    return resolveSemanticOwner(sourceId, elementsById, nextTrail);
  }
  if (element.type === "text") {
    if (element.containerId) {
      return resolveSemanticOwner(element.containerId, elementsById, nextTrail);
    }
    const explicitOwner = FREE_TEXT_OWNERS[element.id];
    if (!explicitOwner) throw new Error(`free text ${element.id} has no explicit semantic owner`);
    if (explicitOwner === element.id) return element.id;
    return resolveSemanticOwner(explicitOwner, elementsById, nextTrail);
  }
  throw new Error(`unsupported semantic owner type ${element.type} for ${element.id}`);
}

function validateSemanticOwnerGraph(elements, elementsById) {
  for (const element of elements) {
    if (element.type === "arrow" || element.type === "text") {
      resolveSemanticOwner(element.id, elementsById);
    }
  }
}

function deriveDescriptor(element, elementsById) {
  if (element.type === "arrow") {
    const owner = element.startBinding?.elementId;
    const target = element.endBinding?.elementId;
    if (!owner || !target || !elementsById.has(owner) || !elementsById.has(target)) {
      throw new Error(`arrow ${element.id} has missing or dangling bindings`);
    }
    const semanticOwner = resolveSemanticOwner(owner, elementsById, [element.id]);
    return {
      semanticOwner,
      module: moduleForOwner(semanticOwner),
      role: "transition",
      groupRule: "BOUND_ARROW_SOURCE",
    };
  }
  if (element.type === "text") {
    if (element.containerId) {
      const container = elementsById.get(element.containerId);
      if (!container) throw new Error(`text ${element.id} has dangling container ${element.containerId}`);
      if (container.type === "arrow") {
        const sourceOwner = container.startBinding?.elementId;
        if (!sourceOwner || !elementsById.has(sourceOwner)) {
          throw new Error(`arrow-label ${element.id} cannot resolve source owner`);
        }
        const owner = resolveSemanticOwner(sourceOwner, elementsById, [element.id, container.id]);
        return {
          semanticOwner: owner,
          module: moduleForOwner(owner),
          role: "transition-label",
          groupRule: "BOUND_ARROW_LABEL_SOURCE",
        };
      }
      const owner = resolveSemanticOwner(container.id, elementsById, [element.id]);
      const nodeRole = roleForNode(owner);
      return {
        semanticOwner: owner,
        module: moduleForOwner(owner),
        role: nodeRole === "passive-card" ? "passive-card-label" : "semantic-label",
        groupRule: "BOUND_NODE_LABEL",
      };
    }
    const owner = FREE_TEXT_OWNERS[element.id];
    if (!owner || !elementsById.has(owner)) {
      throw new Error(`free text ${element.id} has no explicit semantic owner`);
    }
    const semanticOwner = owner === element.id
      ? owner
      : resolveSemanticOwner(owner, elementsById, [element.id]);
    return {
      semanticOwner,
      module: moduleForOwner(semanticOwner),
      role: element.id === "alg2_title"
        ? "canvas-title"
        : element.id.includes("zone_")
          ? "zone-label"
          : "module-header",
      groupRule: "EXPLICIT_FREE_TEXT_OWNER",
    };
  }
  if (!["rectangle", "diamond", "ellipse"].includes(element.type)) {
    throw new Error(`unsupported scene element type ${element.type} for ${element.id}`);
  }
  return {
    semanticOwner: element.id,
    module: moduleForOwner(element.id),
    role: roleForNode(element.id),
    groupRule: "SELF_SEMANTIC_NODE",
  };
}

function empiricalProfileFor(ownerId) {
  return EMPIRICAL_PROFILES.find(({ pattern }) => pattern.test(ownerId)) ?? null;
}

function sourcesForClaims(claimRefs, context) {
  const sourceRefs = [];
  for (const claimRef of claimRefs) {
    const claim = context.claims.get(claimRef);
    if (!claim) throw new Error(`empirical profile references missing claim ${claimRef}`);
    sourceRefs.push(...claim.source_ids.split(";").map((source) => source.trim()).filter(Boolean));
  }
  return stableSort(sourceRefs);
}

function refsForDecisions(decisionRefs, registry) {
  return stableSort(decisionRefs.flatMap((decisionRef) => registry.get(decisionRef) ?? []));
}

function reversalForClaims(claimRefs, context) {
  return claimRefs.map((claimRef) => {
    const condition = context.claims.get(claimRef)?.reversal_condition?.trim();
    if (!condition) throw new Error(`claim ${claimRef} has no reversal_condition`);
    return `${claimRef}: ${condition}`;
  }).join(" | ");
}

function mechanicalReversalFor(element, descriptor) {
  const evidenceCondition =
    "Promote it to EMPIRICAL only if the decision register cites direct evidence for this exact mechanism.";
  if (descriptor.role === "transition") {
    return `Invalidate this trace if frozen arrow ${element.id}'s source, guard, target, or owning decision contract changes. ${evidenceCondition}`;
  }
  if (descriptor.role === "transition-label") {
    return `Invalidate this trace if bound arrow label ${element.id}'s content, arrow binding, source, guard, or target changes. ${evidenceCondition}`;
  }
  if (descriptor.role === "semantic-label" || descriptor.role === "passive-card-label") {
    return `Invalidate this trace if bound label content for ${descriptor.semanticOwner}, its container binding, or its owning decision contract changes. ${evidenceCondition}`;
  }
  if (descriptor.role === "semantic-node") {
    return `Invalidate this trace if the exact node contract for ${descriptor.semanticOwner}, its module ownership, or its mapped decision contract changes. ${evidenceCondition}`;
  }
  if (descriptor.role === "passive-card") {
    return `Invalidate this trace if passive contract ${descriptor.semanticOwner}, its non-executable status, or its module ownership changes. ${evidenceCondition}`;
  }
  return `Invalidate this trace if ${descriptor.role} ${element.id}, its explicit owner ${descriptor.semanticOwner}, or its non-executable contract changes. ${evidenceCondition}`;
}

function rowForElement(element, context) {
  const descriptor = deriveDescriptor(element, context.elementsById);
  const profile = empiricalProfileFor(descriptor.semanticOwner);
  const policyBearingRole = descriptor.role === "semantic-node" || descriptor.role === "semantic-label";
  const empirical = Boolean(
    policyBearingRole
      && context.catalogOwnerIds.has(descriptor.semanticOwner)
      && profile
      && profile.empirical !== false,
  );
  const scope = descriptor.role === "canvas-title" || descriptor.role === "zone" || descriptor.role === "zone-label";
  const traceKind = empirical ? "EMPIRICAL" : scope ? "SCOPE" : "MECHANICAL";
  const decisionRefs = empirical
    ? stableSort(profile.decisionRefs)
    : scope
      ? []
      : stableSort(profile?.decisionRefs ?? MODULE_PRIMARY_DECISION[descriptor.module] ?? []);
  const claimRefs = empirical ? stableSort(profile.claimRefs) : [];
  const sourceRefs = empirical ? sourcesForClaims(claimRefs, context) : [];
  const contradictionRefs = empirical
    ? refsForDecisions(decisionRefs, context.decisionContradictions)
    : [];
  const redTeamRefs = empirical
    ? refsForDecisions(decisionRefs, context.decisionRedTeamRefs)
    : [];
  const rationale = empirical
    ? `Catalogued policy node ${descriptor.semanticOwner}; claims are limited to the decision-register spine and exact evidence-ledger source lineage.`
    : scope
      ? `Canvas organization is SCOPE metadata; it carries no empirical claim and adds no executable transition.`
      : profile?.rationale
        ?? (decisionRefs.length > 0
          ? `This ${descriptor.role} operationalizes ${decisionRefs.join(", ")} as a non-empirical graph contract; the cited research does not validate this exact protocol mechanism.`
          : `This ${descriptor.role} is a non-empirical structural contract and is not presented as research evidence.`);
  const reversalCondition = empirical
    ? reversalForClaims(claimRefs, context)
    : scope
      ? `Reclassify this row if the approved algorithm scope, zone ownership, or motion exclusion changes.`
      : policyBearingRole && profile?.reversalCondition
        ? profile.reversalCondition
        : mechanicalReversalFor(element, descriptor);
  return {
    elementId: element.id,
    elementType: element.type,
    semanticOwner: descriptor.semanticOwner,
    module: descriptor.module,
    role: descriptor.role,
    groupRule: descriptor.groupRule,
    traceKind,
    decisionRefs,
    claimRefs,
    sourceRefs,
    contradictionRefs,
    redTeamRefs,
    rationale,
    reversalCondition,
  };
}

function coverageForRows(scene, rows) {
  return {
    sceneElementCount: scene.elements.length,
    mapRowCount: rows.length,
    uniqueSemanticOwners: new Set(rows.map(({ semanticOwner }) => semanticOwner)).size,
    byElementType: sortedCountObject(rows.map(({ elementType }) => elementType)),
    byRole: sortedCountObject(rows.map(({ role }) => role)),
    byModule: sortedCountObject(rows.map(({ module }) => module)),
    byTraceKind: sortedCountObject(rows.map(({ traceKind }) => traceKind)),
  };
}

function evidenceMapForContext(context) {
  const rows = context.scene.elements
    .map((element) => rowForElement(element, context))
    .sort(({ elementId: left }, { elementId: right }) => left.localeCompare(right));
  return {
    schemaVersion: "1.0.0",
    artifact: ARTIFACT_NAME,
    description: ARTIFACT_DESCRIPTION,
    supportedGroupRules: [...SUPPORTED_GROUP_RULES],
    inputHashes: context.inputHashes,
    task7Oracle: {
      briefSha256: TASK7_BRIEF_SHA256,
      briefFileSha256: context.inputHashes.task7Brief,
      manifestContractSchemaVersion: TASK7_MANIFEST_CONTRACT_SCHEMA_VERSION,
      manifestContractSha256: TASK7_MANIFEST_CONTRACT_SHA256,
      oracleFileSha256: context.inputHashes.task7Oracle,
    },
    researchRegistry: {
      claimCount: context.claims.size,
      sourceCount: context.sources.size,
      contradictionCount: context.contradictionRefs.size,
    },
    rowsSha256: hashBytes(JSON.stringify(rows)),
    coverage: coverageForRows(context.scene, rows),
    rows,
  };
}

export function generateEvidenceMap(inputPaths = DEFAULT_INPUT_PATHS) {
  return evidenceMapForContext(loadContext(inputPaths));
}

export function readEvidenceMap(path = DEFAULT_EVIDENCE_MAP_PATH) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function issue(code, detail) {
  return { code, detail };
}

function hasText(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function validStringArray(value) {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

function plainRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasExactFields(value, fields) {
  return plainRecord(value) && equalJson(
    Object.keys(value).sort(),
    [...fields].sort(),
  );
}

function validRowSchema(row) {
  if (!hasExactFields(row, ROW_FIELDS)) return false;
  for (const field of [
    "elementId",
    "elementType",
    "semanticOwner",
    "module",
    "role",
    "groupRule",
    "traceKind",
    "rationale",
    "reversalCondition",
  ]) {
    if (typeof row[field] !== "string") return false;
  }
  return [
    "decisionRefs",
    "claimRefs",
    "sourceRefs",
    "contradictionRefs",
    "redTeamRefs",
  ].every((field) => validStringArray(row[field]));
}

function validateRegistryRefs(row, context, issues) {
  const refs = [
    ["decisionRefs", context.decisions, "EVIDENCE_MAP_DECISION_REF_INVALID"],
    ["claimRefs", context.claims, "EVIDENCE_MAP_CLAIM_REF_INVALID"],
    ["sourceRefs", context.sources, "EVIDENCE_MAP_SOURCE_REF_INVALID"],
    ["contradictionRefs", context.contradictionRefs, "EVIDENCE_MAP_CONTRADICTION_REF_INVALID"],
    ["redTeamRefs", context.redTeamRefs, "EVIDENCE_MAP_RED_TEAM_REF_INVALID"],
  ];
  for (const [field, registry, code] of refs) {
    if (!validStringArray(row[field])) {
      issues.push(issue(code, `${row.elementId}:${field}:not-string-array`));
      continue;
    }
    for (const reference of row[field]) {
      const present = registry instanceof Map ? registry.has(reference) : registry.has(reference);
      if (!present) issues.push(issue(code, `${row.elementId}:${reference}`));
    }
  }
}

function validateEmpiricalTrace(row, context, issues) {
  if (row.traceKind !== "EMPIRICAL") {
    if ((row.claimRefs?.length ?? 0) > 0 || (row.sourceRefs?.length ?? 0) > 0 ||
      (row.contradictionRefs?.length ?? 0) > 0 || (row.redTeamRefs?.length ?? 0) > 0) {
      issues.push(issue("EVIDENCE_MAP_NON_EMPIRICAL_EVIDENCE_FORBIDDEN", row.elementId));
    }
    if (!hasText(row.rationale)) {
      issues.push(issue("EVIDENCE_MAP_NON_EMPIRICAL_RATIONALE_MISSING", row.elementId));
    }
    return;
  }
  if ((row.decisionRefs?.length ?? 0) === 0 || (row.claimRefs?.length ?? 0) === 0 ||
    (row.sourceRefs?.length ?? 0) === 0) {
    issues.push(issue("EVIDENCE_MAP_EMPIRICAL_TRACE_INCOMPLETE", row.elementId));
  }
  const validClaims = (row.claimRefs ?? []).filter((claimRef) => context.claims.has(claimRef));
  const validDecisions = (row.decisionRefs ?? []).filter((decisionRef) => context.decisions.has(decisionRef));
  const allowedClaims = new Set(validDecisions.flatMap(
    (decisionRef) => context.decisionClaims.get(decisionRef) ?? [],
  ));
  const unsupportedClaim = validClaims.find((claimRef) => !allowedClaims.has(claimRef));
  const unsupportedDecision = validDecisions.find((decisionRef) => {
    const decisionClaims = new Set(context.decisionClaims.get(decisionRef) ?? []);
    return !validClaims.some((claimRef) => decisionClaims.has(claimRef));
  });
  if (unsupportedClaim || unsupportedDecision) {
    issues.push(issue(
      "EVIDENCE_MAP_DECISION_CLAIM_MISMATCH",
      `${row.elementId}:${unsupportedClaim ?? unsupportedDecision}`,
    ));
  }
  const expectedSources = sourcesForClaims(validClaims, context);
  if (!equalJson(stableSort(row.sourceRefs ?? []), expectedSources)) {
    issues.push(issue("EVIDENCE_MAP_CLAIM_SOURCE_MISMATCH", row.elementId));
  }
  const expectedContradictions = refsForDecisions(validDecisions, context.decisionContradictions);
  if (!equalJson(stableSort(row.contradictionRefs ?? []), expectedContradictions)) {
    issues.push(issue("EVIDENCE_MAP_CONTRADICTION_REF_MISMATCH", row.elementId));
  }
  const expectedRedTeam = refsForDecisions(validDecisions, context.decisionRedTeamRefs);
  if (!equalJson(stableSort(row.redTeamRefs ?? []), expectedRedTeam)) {
    issues.push(issue("EVIDENCE_MAP_RED_TEAM_REF_MISMATCH", row.elementId));
  }
}

export function validateEvidenceMap(map, inputPaths = DEFAULT_INPUT_PATHS) {
  const issues = [];
  let context;
  let expected;
  try {
    context = loadContext(inputPaths, { allowStaleInputs: true });
    expected = evidenceMapForContext(context);
  } catch (error) {
    return [issue("EVIDENCE_MAP_INPUT_INVALID", error.message)];
  }
  if (!plainRecord(map)) return [issue("EVIDENCE_MAP_DOCUMENT_INVALID", "not-object")];
  if (!hasExactFields(map, TOP_LEVEL_FIELDS)) {
    issues.push(issue(
      "EVIDENCE_MAP_TOP_LEVEL_SCHEMA_INVALID",
      Object.keys(map).sort().join(","),
    ));
  }
  if (map.schemaVersion !== "1.0.0") {
    issues.push(issue("EVIDENCE_MAP_SCHEMA_UNSUPPORTED", String(map.schemaVersion)));
  }
  if (map.artifact !== ARTIFACT_NAME) {
    issues.push(issue("EVIDENCE_MAP_ARTIFACT_MISMATCH", String(map.artifact)));
  }
  if (map.description !== ARTIFACT_DESCRIPTION) {
    issues.push(issue("EVIDENCE_MAP_DESCRIPTION_MISMATCH", String(map.description)));
  }
  if (!hasExactFields(map.task7Oracle, TASK7_ORACLE_FIELDS)) {
    issues.push(issue(
      "EVIDENCE_MAP_TASK7_ORACLE_SCHEMA_INVALID",
      plainRecord(map.task7Oracle) ? Object.keys(map.task7Oracle).sort().join(",") : "not-object",
    ));
  } else if (!equalJson(map.task7Oracle, expected.task7Oracle)) {
    issues.push(issue("EVIDENCE_MAP_TASK7_ORACLE_MISMATCH", "task7Oracle"));
  }
  if (!hasExactFields(map.researchRegistry, RESEARCH_REGISTRY_FIELDS)) {
    issues.push(issue(
      "EVIDENCE_MAP_RESEARCH_REGISTRY_SCHEMA_INVALID",
      plainRecord(map.researchRegistry)
        ? Object.keys(map.researchRegistry).sort().join(",")
        : "not-object",
    ));
  } else if (!equalJson(map.researchRegistry, expected.researchRegistry)) {
    issues.push(issue("EVIDENCE_MAP_RESEARCH_REGISTRY_MISMATCH", "researchRegistry"));
  }
  if (!Array.isArray(map.supportedGroupRules) || !equalJson(map.supportedGroupRules, SUPPORTED_GROUP_RULES)) {
    issues.push(issue("EVIDENCE_MAP_GROUP_RULE_REGISTRY_MISMATCH", "supportedGroupRules"));
  }
  for (const groupRule of Array.isArray(map.supportedGroupRules) ? map.supportedGroupRules : []) {
    if (!SUPPORTED_GROUP_RULES.includes(groupRule)) {
      issues.push(issue("EVIDENCE_MAP_GROUP_RULE_UNSUPPORTED", `registry:${groupRule}`));
    }
  }
  if (!hasExactFields(map.inputHashes, Object.keys(DEFAULT_INPUT_PATHS))) {
    issues.push(issue(
      "EVIDENCE_MAP_INPUT_HASH_SCHEMA_INVALID",
      plainRecord(map.inputHashes) ? Object.keys(map.inputHashes).sort().join(",") : "not-object",
    ));
  }
  for (const [name, frozenHash] of Object.entries(FROZEN_INPUT_HASHES)) {
    if (context.inputHashes[name] !== frozenHash) {
      issues.push(issue(
        "EVIDENCE_MAP_INPUT_HASH_STALE",
        `${name}:${context.inputHashes[name]}:${frozenHash}`,
      ));
    }
  }
  for (const [name, expectedHash] of Object.entries(expected.inputHashes)) {
    const actualHash = map.inputHashes?.[name];
    if (actualHash !== expectedHash) {
      issues.push(issue("EVIDENCE_MAP_INPUT_HASH_STALE", `${name}:${actualHash ?? "<missing>"}:${expectedHash}`));
    }
  }
  if (!Array.isArray(map.rows)) {
    issues.push(issue("EVIDENCE_MAP_ROWS_INVALID", "rows:not-array"));
    return issues;
  }
  const malformedRowIndexes = [];
  for (const [rowIndex, row] of map.rows.entries()) {
    if (!validRowSchema(row)) {
      malformedRowIndexes.push(rowIndex);
      issues.push(issue(
        "EVIDENCE_MAP_ROW_SCHEMA_INVALID",
        `${rowIndex}:${plainRecord(row) ? Object.keys(row).sort().join(",") : "not-object"}`,
      ));
    }
  }
  if (map.rowsSha256 !== hashBytes(JSON.stringify(map.rows))) {
    issues.push(issue("EVIDENCE_MAP_ROWS_HASH_STALE", String(map.rowsSha256)));
  }
  if (malformedRowIndexes.length === 0 &&
    !equalJson(map.coverage, coverageForRows(context.scene, map.rows))) {
    issues.push(issue("EVIDENCE_MAP_COVERAGE_STALE", "coverage"));
  }

  const sceneIds = new Set(context.scene.elements.map(({ id }) => id));
  const rowCounts = new Map();
  for (const row of map.rows) {
    const elementId = row?.elementId;
    rowCounts.set(elementId, (rowCounts.get(elementId) ?? 0) + 1);
  }
  for (const elementId of sceneIds) {
    if (!rowCounts.has(elementId)) issues.push(issue("EVIDENCE_MAP_ELEMENT_MISSING", elementId));
  }
  for (const [elementId, count] of rowCounts) {
    if (!sceneIds.has(elementId)) issues.push(issue("EVIDENCE_MAP_ELEMENT_EXTRA", String(elementId)));
    if (count > 1) issues.push(issue("EVIDENCE_MAP_ELEMENT_DUPLICATE", `${elementId}:${count}`));
  }

  const expectedRows = new Map(expected.rows.map((row) => [row.elementId, row]));
  for (const row of map.rows) {
    if (!validRowSchema(row) || !sceneIds.has(row.elementId)) continue;
    const expectedRow = expectedRows.get(row.elementId);
    const scalarFields = [
      ["elementType", "EVIDENCE_MAP_ELEMENT_TYPE_MISMATCH"],
      ["semanticOwner", "EVIDENCE_MAP_OWNER_MISMATCH"],
      ["module", "EVIDENCE_MAP_MODULE_MISMATCH"],
      ["role", "EVIDENCE_MAP_ROLE_MISMATCH"],
      ["traceKind", "EVIDENCE_MAP_TRACE_KIND_MISMATCH"],
    ];
    for (const [field, code] of scalarFields) {
      if (row[field] !== expectedRow[field]) {
        issues.push(issue(code, `${row.elementId}:${row[field]}:${expectedRow[field]}`));
      }
    }
    if (!SUPPORTED_GROUP_RULES.includes(row.groupRule)) {
      issues.push(issue("EVIDENCE_MAP_GROUP_RULE_UNSUPPORTED", `${row.elementId}:${row.groupRule}`));
    } else if (row.groupRule !== expectedRow.groupRule) {
      issues.push(issue("EVIDENCE_MAP_GROUP_RULE_MISMATCH", `${row.elementId}:${row.groupRule}`));
    }
    validateRegistryRefs(row, context, issues);
    validateEmpiricalTrace(row, context, issues);
    if (!hasText(row.reversalCondition)) {
      issues.push(issue("EVIDENCE_MAP_REVERSAL_MISSING", row.elementId));
    }
    const arrayFields = [
      ["decisionRefs", "EVIDENCE_MAP_DECISION_REF_MISMATCH"],
      ["claimRefs", "EVIDENCE_MAP_CLAIM_REF_MISMATCH"],
      ["sourceRefs", "EVIDENCE_MAP_SOURCE_REF_MISMATCH"],
      ["contradictionRefs", "EVIDENCE_MAP_CONTRADICTION_REF_MISMATCH"],
      ["redTeamRefs", "EVIDENCE_MAP_RED_TEAM_REF_MISMATCH"],
    ];
    for (const [field, code] of arrayFields) {
      if (!equalJson(row[field], expectedRow[field])) issues.push(issue(code, `${row.elementId}:${field}`));
    }
    if (row.rationale !== expectedRow.rationale) {
      issues.push(issue("EVIDENCE_MAP_RATIONALE_MISMATCH", row.elementId));
    }
    if (row.reversalCondition !== expectedRow.reversalCondition) {
      issues.push(issue("EVIDENCE_MAP_REVERSAL_MISMATCH", row.elementId));
    }
  }
  return issues;
}

function reportForMap(map, mapFileHash) {
  const hashRows = Object.entries(map.inputHashes)
    .map(([name, hash]) => `| ${name} | \`${hash}\` |`)
    .join("\n");
  const coverageRows = [
    ["Raw scene elements", map.coverage.sceneElementCount],
    ["Resolved rows", map.coverage.mapRowCount],
    ["Unique semantic owners", map.coverage.uniqueSemanticOwners],
    ...Object.entries(map.coverage.byElementType).map(([key, value]) => [`Type: ${key}`, value]),
    ...Object.entries(map.coverage.byTraceKind).map(([key, value]) => [`Trace: ${key}`, value]),
  ].map(([name, count]) => `| ${name} | ${count} |`).join("\n");
  const semanticAuditIds = [
    "alg2_m_authorize",
    "alg2_m_intent",
    "alg2_a_authority_gate",
    "alg2_a_d22",
    "alg2_a_creative_scope",
    "alg2_a_taste_modalities",
    "alg2_a_design_debt",
    "alg2_a_ds_available",
    "alg2_a_no_existing_ds",
    "alg2_a_greenfield_seed",
    "alg2_b_strategy",
    "alg2_b_strategy_portfolio",
    "alg2_b_egress",
    "alg2_b_compile_ast",
    "alg2_b_apply",
    "alg2_b_semantic_checkpoint",
    "alg2_b_cost_settle",
    "alg2_c_validation_barrier",
    "alg2_c_repair_eligibility",
    "alg2_c_preview_payload",
    "alg2_c_approval_request",
    "alg2_c_cm100",
  ];
  const rowsById = new Map(map.rows.map((row) => [row.elementId, row]));
  const semanticAuditRows = semanticAuditIds.map((elementId) => {
    const row = rowsById.get(elementId);
    return `| \`${elementId}\` | ${row.decisionRefs.join(", ")} | ${row.claimRefs.join(", ")} |`;
  }).join("\n");
  return `# Task 9 evidence-map audit report

Status: **PASS**. The companion map adds no executable arrow and does not alter the scene, manifest, runner, scenarios, ledgers, encoder, share export, or canvas.

## Coverage

| Measure | Count |
| --- | ---: |
${coverageRows}

- Rows SHA-256: \`${map.rowsSha256}\`
- Checked-in map file SHA-256: \`${mapFileHash}\`
- Duplicate IDs: **0**
- Missing raw element IDs: **0**
- Extra raw element IDs: **0**

Every raw shape, bound node label, arrow, bound arrow label, zone, passive card, and free header/title has one resolved row. Arrows and their labels inherit the bound source node as semantic owner; this is trace metadata only and creates no transition.

## Frozen input hashes

| Input | SHA-256 |
| --- | --- |
${hashRows}

## Task 7 oracle provenance

| Pin | SHA-256 |
| --- | --- |
| Oracle-declared authoritative brief | \`${map.task7Oracle.briefSha256}\` |
| Physical authoritative brief bytes | \`${map.task7Oracle.briefFileSha256}\` |
| Manifest contract schema | \`${map.task7Oracle.manifestContractSchemaVersion}\` |
| Exact manifest contract | \`${map.task7Oracle.manifestContractSha256}\` |
| Oracle source file | \`${map.task7Oracle.oracleFileSha256}\` |

Generation reads and hashes the physical Task 7 brief, requires its bytes to match the oracle-declared brief SHA, validates the manifest's closed baseline shape, then validates the scene and manifest against the exact Task 7 v9 contract oracle. A content-matched regeneration cannot bless an absent or changed brief, a malformed manifest, a semantically stale Task 7 contract, a changed oracle source, or any other changed frozen input.

## Research registry freeze

The frozen research inputs contain exactly ${map.researchRegistry.claimCount} claims, ${map.researchRegistry.sourceCount} sources, and ${map.researchRegistry.contradictionCount} contradictions. Generation validates the complete contiguous C0001–C0072, S0001–S0077, and CT-001–CT-014 inventories and verifies every claim's source lineage, including claims not selected by a scene-owner profile. New C0059–C0072, S0065–S0077, and CT-013–CT-014 records remain unmapped unless an explicit semantic profile selects them.

## Evidence boundary

Only policy-bearing semantic nodes that are also present in the 376-node human-readable catalog may be \`EMPIRICAL\`. Their claims must be in the selected DR's claim spine, and their source IDs must equal the exact transitive union from \`05-evidence-ledger.csv\` and exist in \`04-source-registry.csv\`. Applicable CT references are derived from the decision register; applicable RT references are derived from the red-team scenarios that name each DR.

Transitions, transition labels, expanded recovery/submachine nodes, passive contracts, and implementation plumbing are \`MECHANICAL\`. Zones and canvas organization are \`SCOPE\`. These rows carry a non-empirical rationale and contract-specific invalidation condition and are forbidden from carrying claims, sources, CT, or RT references. Evidence attached to a policy node supports the named decision lineage; it does not claim that research validates the exact protocol mechanism.

## Semantic mapping audit

The audit checks 22 representative evidence families covering every explicit profile rule, then mutation-swaps unrelated families to prove the validator rejects cross-family decisions, claims, sources, contradictions, red-team references, and reversal lineage.

| Representative owner | Decisions | Claims |
| --- | --- | --- |
${semanticAuditRows}

The corrected separations are explicit: \`alg2_a_ds_available\` belongs to existing-design context (DR-08), \`alg2_a_no_existing_ds\` to latent-system uncertainty (DR-09), and only \`alg2_a_greenfield_seed\` remains greenfield planning (DR-06). \`alg2_m_authorize\` and AP000–AP030 use only the direct permission/human-approval lineage DR-20 → C0029 → S0031; \`alg2_b_egress\` alone retains the injection/minimization lineage C0028/C0030. \`alg2_a_design_debt\` and \`alg2_b_cost_settle\` remain MECHANICAL because the ledger has no direct claim validating their exact consistency-versus-quality/debt assessment or cost-settlement protocol.

## Fail-closed validator

The validator rejects unknown or missing top-level, input-hash, Task 7 provenance, and row fields; wrong artifact or description literals; malformed/null rows; missing/duplicate/extra rows; wrong type, semantic owner, module, role, or group rule; unsupported group-rule registries; container/owner cycles; invalid DR/claim/source/CT/RT references; decision-to-claim and claim-to-source mismatches; evidence on non-empirical rows; missing rationale or reversal conditions; stale row hashes; malformed or semantically stale manifests; and stale frozen-input hashes.

## P0 / P1 / P2 self-audit

### P0 — 0 blockers

No element is uncovered, duplicated, or allowed to create an executable edge. No empirical row is source-free.

### P1 — 0 blockers

The exact frozen scene, manifest, ledger, decision register, Task 7 oracle source, physical authoritative brief bytes, oracle-declared brief SHA, Task 7 v9 schema, and manifest-contract SHA are pinned and validated. The 72-claim ledger, 77-source registry, 14-entry contradiction log, red-team catalogue, human-readable catalog, spec, and plan hashes are pinned as additional provenance. All 22 evidence-family representatives have exact decision, claim, and source lineage.

### P2 — 0 open findings

Container and semantic-owner cycles return stable input issues, malformed rows never escape as exceptions, the report is freshness-tested byte-for-byte, and mechanical reversal conditions now name the exact node, label, arrow source/guard/target, passive contract, or explicit-owner contract that invalidates the trace. The 376-node catalog boundary remains deliberate: expanded Task 6 machinery is \`MECHANICAL\`, never silently promoted by prefix.

## Verdict

The 9,138/9,138 trace is complete for the frozen inputs. Any change to a pinned input, Task 7 oracle, row schema or resolution, group rule, evidence lineage, reversal/rationale boundary, or generated report fails validation or freshness verification until explicitly re-audited.
`;
}

export function writeEvidenceMapArtifacts({
  inputPaths = DEFAULT_INPUT_PATHS,
  mapPath = DEFAULT_EVIDENCE_MAP_PATH,
  reportPath = DEFAULT_EVIDENCE_MAP_REPORT_PATH,
} = {}) {
  const map = generateEvidenceMap(inputPaths);
  const mapText = `${JSON.stringify(map, null, 2)}\n`;
  const mapFileHash = hashBytes(mapText);
  writeFileSync(mapPath, mapText);
  writeFileSync(reportPath, reportForMap(map, mapFileHash));
  return { map, mapFileHash, mapPath, reportPath };
}

function runCli(argv) {
  const write = argv.includes("--write");
  if (argv.some((argument) => !["--write"].includes(argument))) {
    throw new Error("usage: node validate-algorithm-v0.2.evidence-map.mjs [--write]");
  }
  const result = write ? writeEvidenceMapArtifacts() : { map: readEvidenceMap() };
  const issues = validateEvidenceMap(result.map);
  const summary = {
    ok: issues.length === 0,
    node: process.version,
    mapPath: DEFAULT_EVIDENCE_MAP_PATH,
    reportPath: DEFAULT_EVIDENCE_MAP_REPORT_PATH,
    rows: result.map.rows?.length ?? 0,
    rowsSha256: result.map.rowsSha256,
    inputHashes: result.map.inputHashes,
    coverage: result.map.coverage,
    issues,
  };
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  if (issues.length > 0) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    runCli(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error.stack ?? error.message}\n`);
    process.exitCode = 1;
  }
}
