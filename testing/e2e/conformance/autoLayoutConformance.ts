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
  'web-chromium' | 'macos-embedded' | 'node';

export interface AutoLayoutConformanceEntry {
  readonly id: string;
  readonly owner: string;
  readonly layer: AutoLayoutConformanceLayer;
  readonly status: AutoLayoutConformanceStatus;
  readonly oracle: AutoLayoutConformanceOracle;
  readonly profiles: readonly AutoLayoutConformanceProfile[];
}

/** One release observation owns each approved UI transition. Algorithmic
 * permutations have explicit owners in autoLayoutDirectEvidence.ts. */
export interface AutoLayoutFlow {
  readonly id: 'F1' | 'F2' | 'F3' | 'F4' | 'F5' | 'F6' | 'F7';
  readonly title: string;
  readonly resetsScenario: boolean;
  readonly coverage: readonly string[];
}
export const AUTO_LAYOUT_FLOWS: readonly AutoLayoutFlow[] = [
  {
    id: 'F1',
    title: 'creation and inferred layout',
    resetsScenario: true,
    coverage: [
      'AL-CREATE-EMPTY',
      'AL-CREATE-INFERRED',
      'AL-CREATE-NONRECURSIVE',
      'AL-CREATE-OPPOSITE-EDGES',
      'AL-CREATE-AFTER-CONTENT',
      'AL-CREATE-SHORT-ROW',
    ],
  },
  {
    id: 'F2',
    title: 'wrappers and atomic multi-selection',
    resetsScenario: true,
    coverage: [
      'AL-WRAP-SINGLE',
      'AL-WRAP-AUTO',
      'AL-WRAP-NEST',
      'AL-WRAP-SCOPES',
      'AL-HISTORY-ATOMIC',
    ],
  },
  {
    id: 'F3',
    title: 'sizing and flow participation',
    resetsScenario: true,
    coverage: [
      'AL-SIZING-MANUAL',
      'AL-SIZING-FILL',
      'AL-PARTICIPATION-OPACITY',
      'AL-EMPTY-MEMORY',
      'AL-EMPTY-RESUME',
      'AL-EMPTY-INSETS',
    ],
  },
  {
    id: 'F4',
    title: 'panel and canvas spacing controls',
    resetsScenario: true,
    coverage: [
      'AL-PANEL-GAP',
      'AL-PANEL-DIRECTION',
      'AL-PANEL-ALIGN',
      'AL-PADDING-TOP',
      'AL-PADDING-LEFT',
      'AL-PADDING-RIGHT',
      'AL-PADDING-BOTTOM',
      'AL-CANCEL-ESCAPE',
      'AL-CANCEL-NEXT-DRAG',
      'AL-WRAP-GAP-ALIGN',
    ],
  },
  {
    id: 'F5',
    title: 'resize, text and nested reflow',
    resetsScenario: true,
    coverage: ['AL-RESIZE-WRAP', 'AL-TEXT-REFLOW', 'AL-NESTED-RETAIN'],
  },
  {
    id: 'F6',
    title: 'instances, tokens and persistence',
    resetsScenario: true,
    coverage: [
      'AL-INSTANCE-WRAP',
      'AL-TOKEN-REFLOW',
      'AL-DUPLICATE-ISOLATION',
      'AL-PERSISTENCE',
    ],
  },
  {
    id: 'F7',
    title: 'drag into, between and out of Auto Layout frames',
    resetsScenario: true,
    coverage: ['AL-DRAG-INTO', 'AL-DRAG-BETWEEN', 'AL-DRAG-OUT'],
  },
];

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

export const AUTO_LAYOUT_CONFORMANCE: readonly AutoLayoutConformanceEntry[] = [
  ...Object.keys(AUTO_LAYOUT_DIRECT_EVIDENCE).map(lowerEntry),
  ...AUTO_LAYOUT_FLOWS.flatMap((flow) =>
    flow.coverage.map((id) => ({
      id,
      owner: `testing/e2e/specs/editor/auto-layout/auto-layout.conformance.e2e.ts#'${id}'`,
      layer: 'product-e2e' as const,
      status: 'covered' as const,
      oracle:
        flow.id === 'F2'
          ? ('selection-and-tree-order' as const)
          : flow.id === 'F6'
            ? ('history-and-persistence' as const)
            : ('exact-geometry' as const),
      profiles: ['web-chromium', 'macos-embedded'] as const,
    })),
  ),
];
