import {
  AUTO_LAYOUT_DIRECT_EVIDENCE,
  type AutoLayoutDirectEvidence,
} from './autoLayoutDirectEvidence.ts';

export type AutoLayoutConformanceLayer =
  | 'product-e2e'
  | 'component'
  | 'integration'
  | 'property'
  | 'external-probe'
  | 'out-of-scope';

export type AutoLayoutConformanceStatus = 'covered' | 'open' | 'out-of-scope';

export type AutoLayoutConformanceOracle =
  | 'exact-geometry'
  | 'public-controls'
  | 'selection-and-tree-order'
  | 'history-and-persistence'
  | 'paint-and-hit'
  | 'canonical-state-and-diagnostics'
  | 'byte-identical-plan'
  | 'external-observation'
  | 'documented-scope-decision';

export type AutoLayoutConformanceProfile =
  | 'web-chromium'
  | 'macos-embedded'
  | 'node';

export interface AutoLayoutConformanceEntry {
  readonly id: string;
  readonly owner: string;
  readonly layer: AutoLayoutConformanceLayer;
  readonly status: AutoLayoutConformanceStatus;
  readonly oracle: AutoLayoutConformanceOracle;
  readonly profiles: readonly AutoLayoutConformanceProfile[];
}

const numbered = (prefix: string, first: number, last: number): string[] =>
  Array.from(
    { length: last - first + 1 },
    (_, index) => `${prefix}-${String(first + index).padStart(3, '0')}`,
  );

const e2eFamily = (family: string, count: number): string[] =>
  numbered(`AL-E2E-${family}`, 1, count);

const FIG_OBS = numbered('FIG-OBS', 1, 68);
const AL_E2E = [
  ...e2eFamily('CREATE', 10),
  ...e2eFamily('AXIS', 11),
  ...e2eFamily('SIZE', 17),
  ...e2eFamily('BOX', 11),
  ...e2eFamily('WRAP', 8),
  ...e2eFamily('PART', 7),
  ...e2eFamily('TEXT', 6),
  ...e2eFamily('NEST', 3),
  ...e2eFamily('IMPORT', 8),
  ...e2eFamily('PERSIST', 3),
  ...e2eFamily('COMP', 4),
  ...e2eFamily('TOKEN', 5),
  ...e2eFamily('MULTI', 4),
  ...e2eFamily('SAFE', 7),
  ...e2eFamily('CANVAS', 29),
];
const AL_IMPORT = numbered('AL-IMPORT', 1, 27);
const AL_PROBE = numbered('AL-PROBE', 27, 101);
const AL_PROPERTY = numbered('AL-PROPERTY', 1, 22);

const NORMATIVE_IDS = [
  ...FIG_OBS,
  ...AL_E2E,
  ...AL_IMPORT,
  ...AL_PROBE,
  ...AL_PROPERTY,
] as const;

export function expectedAutoLayoutNormativeIds(): readonly string[] {
  return NORMATIVE_IDS;
}

const ids = (...groups: readonly (string | readonly string[])[]): string[] =>
  groups.flatMap((group) => (typeof group === 'string' ? [group] : group));

/**
 * Product IDs are listed only when the named flow contains the complete public
 * transition and oracle. Everything else must have one explicit entry in
 * `autoLayoutDirectEvidence.ts`; there is no family/range fallback.
 */
const FLOW_COVERAGE = {
  F1: ids(
    'FIG-OBS-027',
    'FIG-OBS-028',
    'FIG-OBS-055',
    'AL-E2E-CREATE-001',
    'AL-E2E-CREATE-002',
    'AL-E2E-CREATE-003',
    'AL-E2E-CREATE-004',
    'AL-E2E-CREATE-005',
    'AL-E2E-CREATE-008',
    'AL-E2E-SIZE-013',
    'AL-E2E-SIZE-014',
    'AL-PROBE-027',
    'AL-PROBE-049',
    'AL-PROBE-051',
    'AL-PROBE-090',
  ),
  F2: ids(
    'FIG-OBS-068',
    'AL-E2E-CREATE-006',
    'AL-E2E-CREATE-007',
    'AL-E2E-CREATE-009',
    'AL-E2E-PERSIST-001',
    'AL-E2E-PERSIST-002',
    'AL-PROBE-050',
    'AL-PROBE-098',
  ),
  F3: ids(
    'FIG-OBS-005',
    'FIG-OBS-006',
    'FIG-OBS-007',
    'FIG-OBS-029',
    'FIG-OBS-030',
    'FIG-OBS-031',
    'FIG-OBS-032',
    'FIG-OBS-033',
    'FIG-OBS-034',
    'FIG-OBS-035',
    'FIG-OBS-036',
    'FIG-OBS-044',
    'FIG-OBS-045',
    'FIG-OBS-057',
    'FIG-OBS-061',
    'AL-E2E-AXIS-001',
    'AL-E2E-AXIS-002',
    'AL-E2E-AXIS-003',
    'AL-E2E-AXIS-004',
    'AL-E2E-AXIS-006',
    'AL-E2E-AXIS-007',
    'AL-E2E-AXIS-008',
    'AL-E2E-AXIS-009',
    'AL-E2E-AXIS-010',
    'AL-E2E-AXIS-011',
    'AL-E2E-WRAP-003',
    'AL-PROBE-028',
    'AL-PROBE-035',
    'AL-PROBE-079',
    'AL-PROBE-085',
    'AL-PROBE-086',
  ),
  F4: ids(
    'FIG-OBS-001',
    'FIG-OBS-002',
    'FIG-OBS-003',
    'FIG-OBS-004',
    'FIG-OBS-008',
    'FIG-OBS-009',
    'FIG-OBS-010',
    'FIG-OBS-011',
    'FIG-OBS-012',
    'FIG-OBS-018',
    'FIG-OBS-019',
    'FIG-OBS-020',
    'FIG-OBS-021',
    'FIG-OBS-037',
    'FIG-OBS-038',
    'FIG-OBS-039',
    'FIG-OBS-040',
    'FIG-OBS-041',
    'FIG-OBS-043',
    'AL-E2E-SIZE-001',
    'AL-E2E-SIZE-002',
    'AL-E2E-SIZE-003',
    'AL-E2E-SIZE-004',
    'AL-E2E-SIZE-005',
    'AL-E2E-SIZE-006',
    'AL-E2E-SIZE-007',
    'AL-E2E-SIZE-008',
    'AL-E2E-SIZE-009',
    'AL-E2E-SIZE-010',
    'AL-E2E-SIZE-011',
    'AL-E2E-SIZE-012',
    'AL-E2E-SIZE-015',
    'AL-E2E-SIZE-016',
    'AL-E2E-SIZE-017',
    'AL-E2E-BOX-001',
    'AL-E2E-BOX-002',
    'AL-E2E-BOX-003',
    'AL-E2E-BOX-004',
    'AL-E2E-BOX-007',
    'AL-E2E-BOX-010',
    'AL-PROBE-033',
    'AL-PROBE-036',
    'AL-PROBE-037',
    'AL-PROBE-053',
    'AL-PROBE-082',
    'AL-PROBE-083',
    'AL-PROBE-087',
    'AL-PROBE-088',
    'AL-PROBE-089',
  ),
  F5: ids(
    'FIG-OBS-013',
    'FIG-OBS-014',
    'FIG-OBS-015',
    'FIG-OBS-016',
    'FIG-OBS-017',
    'FIG-OBS-022',
    'FIG-OBS-023',
    'FIG-OBS-024',
    'FIG-OBS-025',
    'FIG-OBS-026',
    'FIG-OBS-047',
    'FIG-OBS-053',
    'FIG-OBS-054',
    'FIG-OBS-059',
    'AL-E2E-BOX-008',
    'AL-E2E-WRAP-001',
    'AL-E2E-WRAP-002',
    'AL-E2E-WRAP-004',
    'AL-E2E-WRAP-005',
    'AL-E2E-WRAP-006',
    'AL-E2E-WRAP-007',
    'AL-E2E-WRAP-008',
    'AL-E2E-PART-001',
    'AL-E2E-PART-002',
    'AL-E2E-PART-003',
    'AL-E2E-PART-004',
    'AL-PROBE-032',
    'AL-PROBE-039',
    'AL-PROBE-040',
    'AL-PROBE-041',
  ),
  F5b: ids(
    'FIG-OBS-042',
    'FIG-OBS-056',
    'FIG-OBS-060',
    'FIG-OBS-062',
    'FIG-OBS-064',
    'FIG-OBS-067',
    'AL-E2E-BOX-005',
    'AL-E2E-BOX-006',
    'AL-E2E-BOX-011',
    'AL-E2E-PART-006',
    'AL-E2E-PART-007',
    'AL-E2E-SAFE-005',
    'AL-PROBE-038',
    // Scale is performed here, so the row about scaling and undoing it is
    // answered here too — F4 owns the sizing controls, not the gesture.
    'AL-PROBE-059',
    'AL-PROBE-080',
    'AL-PROBE-084',
    'AL-PROBE-092',
  ),
  F6: ids(
    'FIG-OBS-050',
    'FIG-OBS-051',
    'FIG-OBS-052',
    'FIG-OBS-058',
    'AL-E2E-TEXT-001',
    'AL-E2E-TEXT-002',
    'AL-E2E-TEXT-003',
    'AL-E2E-TEXT-005',
    'AL-E2E-TEXT-006',
    'AL-E2E-NEST-001',
    'AL-E2E-NEST-002',
    'AL-PROBE-034',
    'AL-PROBE-042',
    'AL-PROBE-043',
    'AL-PROBE-044',
  ),
  F7: ids(
    'FIG-OBS-065',
    'AL-E2E-CREATE-010',
    'AL-E2E-COMP-001',
    'AL-E2E-COMP-002',
    'AL-E2E-COMP-003',
    'AL-E2E-COMP-004',
    'AL-PROBE-046',
    'AL-PROBE-055',
    'AL-PROBE-058',
    'AL-PROBE-094',
    'AL-PROBE-099',
  ),
  F8: ids(
    'AL-E2E-TOKEN-001',
    'AL-E2E-TOKEN-002',
    'AL-E2E-TOKEN-003',
    'AL-E2E-TOKEN-004',
    'AL-E2E-TOKEN-005',
    'AL-PROBE-045',
    'AL-PROBE-064',
    'AL-PROBE-076',
    'AL-PROBE-081',
    'AL-PROBE-100',
    'AL-PROBE-101',
  ),
  F9: ids(
    'FIG-OBS-066',
    'AL-E2E-MULTI-001',
    'AL-E2E-MULTI-002',
    'AL-E2E-MULTI-003',
    'AL-E2E-MULTI-004',
    'AL-PROBE-095',
    'AL-PROBE-096',
    'AL-PROBE-097',
  ),
  F10: ids(
    'AL-E2E-CANVAS-001',
    'AL-E2E-CANVAS-002',
    'AL-E2E-CANVAS-003',
    'AL-E2E-CANVAS-004',
    'AL-E2E-CANVAS-005',
    'AL-E2E-CANVAS-006',
    'AL-E2E-CANVAS-007',
    'AL-E2E-CANVAS-008',
    'AL-E2E-CANVAS-009',
    'AL-E2E-CANVAS-010',
    'AL-E2E-CANVAS-011',
    'AL-E2E-CANVAS-012',
    'AL-E2E-CANVAS-013',
  ),
  F11: ids(
    'AL-E2E-CANVAS-014',
    'AL-E2E-CANVAS-015',
    'AL-E2E-CANVAS-016',
    'AL-E2E-CANVAS-017',
    'AL-E2E-CANVAS-018',
    'AL-E2E-CANVAS-019',
    'AL-E2E-CANVAS-020',
    'AL-E2E-CANVAS-021',
    'AL-E2E-CANVAS-022',
    'AL-E2E-CANVAS-023',
    'AL-E2E-CANVAS-024',
    'AL-E2E-CANVAS-025',
    'AL-E2E-CANVAS-026',
    'AL-E2E-CANVAS-027',
    'AL-E2E-CANVAS-028',
    'AL-E2E-CANVAS-029',
  ),
} as const;

export interface AutoLayoutFlow {
  readonly id: keyof typeof FLOW_COVERAGE;
  readonly title: string;
  readonly resetsScenario: true;
  readonly coverage: readonly string[];
}

export const AUTO_LAYOUT_FLOWS: readonly AutoLayoutFlow[] = [
  {
    id: 'F1',
    title: 'create, wrap, and insert',
    resetsScenario: true,
    coverage: FLOW_COVERAGE.F1,
  },
  {
    id: 'F2',
    title: 'structure, clipboard, and persistence',
    resetsScenario: true,
    coverage: FLOW_COVERAGE.F2,
  },
  {
    id: 'F3',
    title: 'axes, alignment, and spacing',
    resetsScenario: true,
    coverage: FLOW_COVERAGE.F3,
  },
  {
    id: 'F4',
    title: 'sizing and layout box',
    resetsScenario: true,
    coverage: FLOW_COVERAGE.F4,
  },
  {
    id: 'F5',
    title: 'responsive canvas behavior',
    resetsScenario: true,
    coverage: FLOW_COVERAGE.F5,
  },
  {
    id: 'F5b',
    title: 'responsive paint, transform, stacking, and reparenting',
    resetsScenario: true,
    coverage: FLOW_COVERAGE.F5b,
  },
  {
    id: 'F6',
    title: 'text and nested reflow',
    resetsScenario: true,
    coverage: FLOW_COVERAGE.F6,
  },
  {
    id: 'F7',
    title: 'component and instance authority',
    resetsScenario: true,
    coverage: FLOW_COVERAGE.F7,
  },
  {
    id: 'F8',
    title: 'tokens and modes',
    resetsScenario: true,
    coverage: FLOW_COVERAGE.F8,
  },
  {
    id: 'F9',
    title: 'atomic multi-selection',
    resetsScenario: true,
    coverage: FLOW_COVERAGE.F9,
  },
  {
    id: 'F10',
    title: 'canvas spacing handles',
    resetsScenario: true,
    coverage: FLOW_COVERAGE.F10,
  },
  {
    id: 'F11',
    title: 'panel spacing, alignment, sizing and live reflow',
    resetsScenario: true,
    coverage: FLOW_COVERAGE.F11,
  },
];

const flowByNormativeId = new Map(
  AUTO_LAYOUT_FLOWS.flatMap((flow) =>
    flow.coverage.map((id) => [id, flow] as const),
  ),
);

function lowerEntry(id: string): AutoLayoutConformanceEntry {
  const evidence = (
    AUTO_LAYOUT_DIRECT_EVIDENCE as Readonly<
      Record<string, AutoLayoutDirectEvidence>
    >
  )[id];
  if (!evidence) {
    throw new Error(
      `Normative Auto Layout id has no explicit direct evidence: ${id}`,
    );
  }
  const [ownerPath, testCaseAnchor, layer, oracle] = evidence;
  const status: AutoLayoutConformanceStatus =
    layer === 'external-probe'
      ? 'open'
      : layer === 'out-of-scope'
        ? 'out-of-scope'
        : 'covered';
  return {
    id,
    owner: `${ownerPath}#${testCaseAnchor}`,
    layer,
    status,
    oracle,
    profiles: status === 'covered' ? ['node'] : [],
  };
}

function productEntry(
  id: string,
  flow: AutoLayoutFlow,
): AutoLayoutConformanceEntry {
  return {
    id,
    owner: `testing/e2e/specs/editor/auto-layout/auto-layout.conformance.e2e.ts#evidence('${id}',`,
    layer: 'product-e2e',
    status: 'covered',
    oracle:
      flow.id === 'F1' ||
      flow.id === 'F2' ||
      flow.id === 'F7' ||
      flow.id === 'F9'
        ? 'selection-and-tree-order'
        : flow.id === 'F4' || flow.id === 'F5' || flow.id === 'F5b'
          ? 'paint-and-hit'
          : flow.id === 'F8'
            ? 'history-and-persistence'
            : 'exact-geometry',
    profiles: ['web-chromium', 'macos-embedded'],
  };
}

export const AUTO_LAYOUT_CONFORMANCE: readonly AutoLayoutConformanceEntry[] =
  NORMATIVE_IDS.map((id) => {
    const flow = flowByNormativeId.get(id);
    return flow ? productEntry(id, flow) : lowerEntry(id);
  });
