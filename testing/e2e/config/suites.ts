import { isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { supportsAutomationCapability } from '../harness/core/runtime/adapters.ts';
import {
  automationProfileTargets,
  type AutomationProfile,
  type AutomationProfileId,
} from '../harness/core/runtime/automationProfile.ts';
import {
  supportsCapability,
  type E2ETarget,
  type HarnessCapability,
} from '../harness/core/runtime/target.ts';
import { E2E_SPECS_DIR, discoverSpecs } from './specCatalog.ts';
import {
  buildPrimarySuitePatterns,
  type WdioSuiteSpecs,
} from './suitePatterns.ts';

const e2eRoot = fileURLToPath(new URL('..', import.meta.url));
const COMPONENT_SPECS_DIR = 'specs/editor/components';
const CREATION_SPECS_DIR = 'specs/editor/creation';
const TOKEN_SPECS_DIR = 'specs/editor/tokens';
const RENDERER_SPECS_DIR = 'specs/renderer';
const AUTH_SPECS_DIR = 'specs/auth';
const FRAME_CREATION_SPEC = 'specs/editor/creation/create-frame.e2e.ts';
const HELD_FRAME_CAPTURE_SPEC =
  'specs/editor/creation/frame-held-capture.e2e.ts';
const SPEC_GLOB_SUFFIX = '**/*.e2e.ts';
const EMBEDDED_SHAPE_CREATION_SPECS = [
  'specs/editor/creation/create-ellipse.e2e.ts',
  'specs/editor/creation/create-frame.e2e.ts',
  'specs/editor/creation/create-polygon.e2e.ts',
  'specs/editor/creation/create-rectangle.e2e.ts',
  'specs/editor/creation/create-section.e2e.ts',
  'specs/editor/creation/create-slice.e2e.ts',
  'specs/editor/creation/create-star.e2e.ts',
] as const;
const WEB_OR_EMBEDDED_PROFILES = [
  'web-chromium',
  'macos-embedded',
] as const satisfies readonly AutomationProfileId[];

export function e2eSpec(relativePath: string): string {
  return resolve(e2eRoot, relativePath);
}

export type PrimarySuiteName =
  | 'editor'
  | 'renderer'
  | 'auth'
  | 'teams'
  | 'product-access';
export type ComposedSuiteName =
  | 'full'
  | 'components'
  | 'creation'
  | 'smoke'
  | 'tokens';
export type SuiteName = PrimarySuiteName | ComposedSuiteName;
export type SuiteCost = 'cheap' | 'expensive';

interface PrimarySuiteDef {
  readonly dir: string;
  readonly platforms?: readonly E2ETarget['os'][];
  readonly requires?: readonly HarnessCapability[];
  readonly cost: SuiteCost;
  readonly expectedRed: boolean;
  readonly execution: 'resettable' | 'isolated';
}

/**
 * A suite is added together with the first maintained product spec it owns.
 * Empty or expected-red product domains are deliberately not public CLI choices.
 */
export const PRIMARY_SUITES = {
  'product-access': {
    dir: 'specs/product-access',
    platforms: ['web'],
    cost: 'cheap',
    expectedRed: false,
    execution: 'isolated',
  },
  teams: {
    dir: 'specs/teams',
    platforms: ['web', 'macos'],
    cost: 'cheap',
    expectedRed: false,
    execution: 'resettable',
  },
  editor: {
    dir: 'specs/editor',
    cost: 'cheap',
    expectedRed: false,
    execution: 'resettable',
  },
  renderer: {
    dir: RENDERER_SPECS_DIR,
    platforms: ['web'],
    requires: ['visualComparison', 'webPageExecution'],
    cost: 'expensive',
    expectedRed: false,
    execution: 'isolated',
  },
  // The web page carries a cookie session and the packaged macOS app a bearer session kept in
  // the Keychain; the specs that hold for both ask the product, not the transport.
  auth: {
    dir: AUTH_SPECS_DIR,
    platforms: ['web', 'macos'],
    cost: 'cheap',
    expectedRed: false,
    execution: 'resettable',
  },
} as const satisfies Record<PrimarySuiteName, PrimarySuiteDef>;

export const PRIMARY_SUITE_NAMES = [
  'editor',
  'renderer',
  'auth',
  'teams',
  'product-access',
] as const satisfies readonly PrimarySuiteName[];

export const COMPOSED_SUITE_NAMES = [
  'full',
  'components',
  'creation',
  'smoke',
  'tokens',
] as const satisfies readonly ComposedSuiteName[];

/** Stable CLI order follows the public `full -> editor -> components, creation -> smoke, tokens` tree. */
export const SUITE_NAMES = [
  'full',
  'editor',
  'components',
  'creation',
  'smoke',
  'tokens',
  'renderer',
  'auth',
  'teams',
  'product-access',
] as const satisfies readonly SuiteName[];

export const FULL_SUITE_MEMBERS = [
  'editor',
  'renderer',
  'auth',
  'teams',
  'product-access',
] as const satisfies readonly PrimarySuiteName[];

export interface SpecEligibility {
  readonly platforms?: readonly E2ETarget['os'][];
  readonly requires?: readonly HarnessCapability[];
  readonly automationProfiles?: readonly AutomationProfileId[];
  readonly explicitOnly?: boolean;
}

interface SpecProfileDomain {
  readonly dir: string;
  readonly automationProfiles: readonly AutomationProfileId[];
}

/**
 * Profile ownership follows product-test domains, not individual files. A new
 * text-creation spec therefore inherits the real keyboard profile without a
 * second registry edit.
 */
export const SPEC_PROFILE_DOMAINS = [
  { dir: 'specs/product-access', automationProfiles: ['web-chromium'] },
  { dir: 'specs/teams', automationProfiles: WEB_OR_EMBEDDED_PROFILES },
  {
    dir: COMPONENT_SPECS_DIR,
    automationProfiles: ['web-chromium', 'macos-mac2'],
  },
  {
    dir: 'specs/editor/creation/text',
    automationProfiles: ['web-chromium', 'macos-mac2'],
  },
  // Transform handles need the document's precise bounds. Embedded supplies
  // those bounds while driving real native pointer and modifier events.
  {
    dir: 'specs/editor/transforms',
    automationProfiles: WEB_OR_EMBEDDED_PROFILES,
  },
  // Token application clicks a chip a few tens of pixels wide and then a menu
  // item inside it, and samples the canvas afterwards. Both want a profile that
  // observes the document: the macOS accessibility bridge does not always
  // report a web control's own geometry.
  {
    dir: TOKEN_SPECS_DIR,
    automationProfiles: WEB_OR_EMBEDDED_PROFILES,
  },
  // Every profile: a session spec is about what the product keeps, which Mac2 reaches through
  // the same page runtime as embedded. Auto ownership still hands it to embedded first.
  {
    dir: AUTH_SPECS_DIR,
    automationProfiles: ['web-chromium', 'macos-embedded', 'macos-mac2'],
  },
  // A file journey crosses the host's file transport: a hidden upload input
  // and a browser download here. The macOS open panel and save panel are
  // different transports, so the domain stays web-only until they are driven.
  {
    dir: 'specs/editor/file',
    automationProfiles: ['web-chromium'],
  },
  // Drives a fake provider through the E2E bridge's DOM controls and reads the
  // layer tree; web only in v1.
  {
    dir: 'specs/editor/autocomplete',
    automationProfiles: ['web-chromium'],
  },
  {
    dir: 'specs/editor/agent',
    automationProfiles: ['web-chromium'],
  },
] as const satisfies readonly SpecProfileDomain[];

/**
 * Whose session a spec's page runs under.
 *
 * - `e2e-account`: the page is served by the static E2E server and is signed in once per
 *   worker with the account the run provisions against the real API server.
 * The retained specs run against the static E2E server and use its account.
 */
export type PageSession = 'e2e-account';

/**
 * Judged by directory prefix, so a glob that stays inside one own-session directory is
 * answered the same way as a file in it, while anything wider defaults to the account.
 */
export function pageSessionForSpec(_spec: string): PageSession {
  return 'e2e-account';
}

export const SPEC_ELIGIBILITY: Readonly<Record<string, SpecEligibility>> = {
  // Separate drivers exercise each renderer's actual held-input transport.
  'specs/teams/live-collaboration.e2e.ts': {
    platforms: ['web'],
    automationProfiles: ['web-chromium'],
  },
  'specs/teams/live-collaboration-tools.e2e.ts': {
    platforms: ['web'],
    automationProfiles: ['web-chromium'],
  },
  'specs/teams/live-collaboration-text.e2e.ts': {
    platforms: ['web'],
    automationProfiles: ['web-chromium'],
  },
  'specs/teams/live-collaboration-tokens.e2e.ts': {
    platforms: ['web'],
    automationProfiles: ['web-chromium'],
  },
  'specs/teams/live-collaboration-native.e2e.ts': {
    platforms: ['macos'],
    automationProfiles: ['macos-embedded'],
  },
  'specs/teams/pending-origins.e2e.ts': {
    platforms: ['web'],
    automationProfiles: ['web-chromium'],
  },
  'specs/teams/provider-login.e2e.ts': {
    platforms: ['web'],
    automationProfiles: ['web-chromium'],
  },
  'specs/teams/native-links.e2e.ts': {
    platforms: ['macos'],
    automationProfiles: ['macos-mac2'],
  },
  'specs/editor/components/instance-property-overrides/instance-descendant-editing.e2e.ts':
    {
      automationProfiles: ['web-chromium', 'macos-embedded'],
    },
  // Presses land at a point INSIDE the instance's own box, and the macOS
  // accessibility bridge does not always report a web control's own geometry —
  // so this belongs on the profile that observes the document.
  'specs/editor/components/instance-property-overrides/instance-entry-guard.e2e.ts':
    {
      automationProfiles: WEB_OR_EMBEDDED_PROFILES,
    },
  ...Object.fromEntries(
    EMBEDDED_SHAPE_CREATION_SPECS.map((spec) => [
      spec,
      { automationProfiles: WEB_OR_EMBEDDED_PROFILES },
    ]),
  ),
  [HELD_FRAME_CAPTURE_SPEC]: {
    automationProfiles: WEB_OR_EMBEDDED_PROFILES,
  },
  'specs/editor/creation/native-pointer.delivery.gate.e2e.ts': {
    automationProfiles: ['macos-embedded'],
    explicitOnly: true,
  },
  'specs/editor/creation/native-pointer.gate.e2e.ts': {
    automationProfiles: ['macos-embedded'],
    explicitOnly: true,
  },
  // The canvas performance rig measures and reports; it is never part of a
  // suite. Embedded, because its input is the native pointer and its numbers
  // are the packaged app's. On web it runs to take CPU profiles of a step
  // (CRYSTAL_PERF_CPU_PROFILE), which the app's webview cannot give.
  'specs/editor/perf/canvas-perf.gate.e2e.ts': {
    automationProfiles: WEB_OR_EMBEDDED_PROFILES,
    explicitOnly: true,
  },
  'specs/editor/creation/text/text-properties.session-parallel.e2e.ts': {
    platforms: ['web'],
  },
  // Opens the server's mailed link in the page and signs back in with a cookie; the packaged
  // app has no address a mail client can open.
  'specs/auth/sign-up-journey.e2e.ts': {
    platforms: ['web'],
  },
  // Aims at and samples a node's own geometry mid-drag, which the macOS
  // accessibility bridge does not always report correctly.
  'specs/editor/transforms/option-drag-duplication.e2e.ts': {
    automationProfiles: WEB_OR_EMBEDDED_PROFILES,
  },
  'specs/editor/transforms/selection-transforms.e2e.ts': {
    automationProfiles: WEB_OR_EMBEDDED_PROFILES,
  },
  'specs/editor/auto-layout/auto-layout.conformance.e2e.ts': {
    automationProfiles: WEB_OR_EMBEDDED_PROFILES,
  },
  // Its domain runs only on `web-chromium` (see `SPEC_PROFILE_DOMAINS`), so on
  // macOS it has no profile at all: it is web-only, not unassigned.
  'specs/editor/file/crystal-round-trip.e2e.ts': {
    platforms: ['web'],
  },
  // Same reason: its domain runs only on `web-chromium`.
  'specs/editor/autocomplete/tab-accepts-ghost.e2e.ts': {
    platforms: ['web'],
  },
  'specs/editor/agent/agent-turn.e2e.ts': {
    platforms: ['web'],
  },
};

export const ISOLATED_SPECS: readonly string[] = [
  'specs/editor/creation/text/text-properties.session-fresh.e2e.ts',
];
const ISOLATED_SPEC_DOMAINS: readonly string[] = [TOKEN_SPECS_DIR];
export const QUARANTINE: readonly string[] = [];

export const EXPLICIT_ONLY_SPECS = Object.entries(SPEC_ELIGIBILITY)
  .filter(([, eligibility]) => eligibility.explicitOnly === true)
  .map(([spec]) => spec);

export type SpecSelection =
  | Readonly<{
      kind: 'suites';
      names: readonly [SuiteName, ...SuiteName[]];
    }>
  | Readonly<{ kind: 'spec'; path: string }>;

export class UnknownSuiteError extends Error {
  readonly suiteName: string;
  readonly knownSuiteNames: readonly SuiteName[];

  constructor(suiteName: string) {
    super(
      `Unknown E2E suite ${JSON.stringify(suiteName)}. Known suites: ${SUITE_NAMES.map((name) => JSON.stringify(name)).join(', ')}`,
    );
    this.name = 'UnknownSuiteError';
    this.suiteName = suiteName;
    this.knownSuiteNames = SUITE_NAMES;
  }
}

export class UnavailableSuiteError extends Error {
  readonly suiteName: SuiteName;
  readonly targetId: E2ETarget['id'];

  constructor(suiteName: SuiteName, targetId: E2ETarget['id']) {
    super(
      `E2E suite ${JSON.stringify(suiteName)} has no available specs on target ${JSON.stringify(targetId)}`,
    );
    this.name = 'UnavailableSuiteError';
    this.suiteName = suiteName;
    this.targetId = targetId;
  }
}

export class UnavailableSpecError extends Error {
  readonly specPath: string;
  readonly targetId: E2ETarget['id'];

  constructor(specPath: string, targetId: E2ETarget['id']) {
    super(
      `E2E spec ${JSON.stringify(specPath)} is unavailable on target ${JSON.stringify(targetId)}`,
    );
    this.name = 'UnavailableSpecError';
    this.specPath = specPath;
    this.targetId = targetId;
  }
}

function isSuiteName(name: string): name is SuiteName {
  return (SUITE_NAMES as readonly string[]).includes(name);
}

function isPrimarySuiteName(name: SuiteName): name is PrimarySuiteName {
  return (PRIMARY_SUITE_NAMES as readonly SuiteName[]).includes(name);
}

export function primarySuitesForSpec(spec: string): PrimarySuiteName[] {
  const normalized = spec.split('\\').join('/');
  return PRIMARY_SUITE_NAMES.filter((name) => {
    const dir = PRIMARY_SUITES[name].dir;
    return normalized === dir || normalized.startsWith(`${dir}/`);
  });
}

export function resolveSuiteCandidates(name: string): readonly string[] {
  if (!isSuiteName(name)) throw new UnknownSuiteError(name);

  const discovered = discoverSpecs();
  if (isPrimarySuiteName(name)) {
    return discovered.filter((spec) =>
      primarySuitesForSpec(spec).includes(name),
    );
  }
  if (name === 'smoke') {
    return discovered.filter((spec) => spec === FRAME_CREATION_SPEC);
  }
  if (name === 'creation') {
    return discovered.filter((spec) =>
      spec.startsWith(`${CREATION_SPECS_DIR}/`),
    );
  }
  if (name === 'components') {
    return discovered.filter((spec) =>
      spec.startsWith(`${COMPONENT_SPECS_DIR}/`),
    );
  }
  if (name === 'tokens') {
    return discovered.filter((spec) => spec.startsWith(`${TOKEN_SPECS_DIR}/`));
  }
  return discovered.filter((spec) => {
    const primary = primarySuitesForSpec(spec)[0];
    return (
      primary !== undefined &&
      (FULL_SUITE_MEMBERS as readonly PrimarySuiteName[]).includes(primary)
    );
  });
}

function normalizeExplicitSpecPath(path: string): string {
  const e2ePackageRoot = resolve(E2E_SPECS_DIR, '..');
  const absolutePath = isAbsolute(path)
    ? resolve(path)
    : resolve(e2ePackageRoot, path);
  const relativePath = relative(E2E_SPECS_DIR, absolutePath);
  if (
    isAbsolute(relativePath) ||
    relativePath === '..' ||
    relativePath.startsWith(`..${sep}`)
  ) {
    throw new Error(
      `Spec path ${JSON.stringify(path)} is outside the E2E specs directory`,
    );
  }
  return `specs/${relativePath.split(sep).join('/')}`;
}

function targetAllowsEligibility(
  target: Readonly<E2ETarget>,
  eligibility: SpecEligibility,
): boolean {
  return (
    (eligibility.platforms === undefined ||
      eligibility.platforms.includes(target.os)) &&
    (eligibility.requires ?? []).every((capability) =>
      supportsCapability(target, capability),
    )
  );
}

export function requirementsForSpec(
  spec: string,
): readonly HarnessCapability[] {
  const normalized = spec.split('\\').join('/');
  const primary = primarySuitesForSpec(normalized)[0];
  if (primary === undefined) return [];
  return [
    ...((PRIMARY_SUITES[primary] as PrimarySuiteDef).requires ?? []),
    ...(SPEC_ELIGIBILITY[normalized]?.requires ?? []),
  ];
}

export function automationProfilesForSpec(
  spec: string,
): readonly AutomationProfileId[] | undefined {
  const normalized = spec.split('\\').join('/');
  const exact = SPEC_ELIGIBILITY[normalized]?.automationProfiles;
  if (exact !== undefined) return exact;
  return SPEC_PROFILE_DOMAINS.find(
    ({ dir }) => normalized === dir || normalized.startsWith(`${dir}/`),
  )?.automationProfiles;
}

export function isSpecTargetEligible(
  target: Readonly<E2ETarget>,
  spec: string,
): boolean {
  const normalized = spec.split('\\').join('/');
  const primary = primarySuitesForSpec(normalized)[0];
  return (
    primary !== undefined &&
    primarySuitesForSpec(normalized).length === 1 &&
    targetAllowsEligibility(
      target,
      PRIMARY_SUITES[primary] as PrimarySuiteDef,
    ) &&
    targetAllowsEligibility(target, SPEC_ELIGIBILITY[normalized] ?? {})
  );
}

export function isSpecProfileEligible(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  spec: string,
): boolean {
  const normalized = spec.split('\\').join('/');
  if (
    !isSpecTargetEligible(target, normalized) ||
    !automationProfileTargets(automationProfile, target)
  ) {
    return false;
  }
  const profileAllowlist = automationProfilesForSpec(normalized);
  return (
    (profileAllowlist === undefined ||
      profileAllowlist.includes(automationProfile.id)) &&
    requirementsForSpec(normalized).every((capability) =>
      supportsAutomationCapability(target, automationProfile, capability),
    )
  );
}

export function resolveSpecSelection(
  selection: SpecSelection,
  target: Readonly<E2ETarget>,
): readonly string[] {
  if (selection.kind === 'spec') {
    const spec = normalizeExplicitSpecPath(selection.path);
    if (!discoverSpecs().includes(spec)) {
      throw new Error(
        `Spec path ${JSON.stringify(selection.path)} is not a discovered E2E spec`,
      );
    }
    if (!isSpecTargetEligible(target, spec)) {
      throw new UnavailableSpecError(spec, target.id);
    }
    return [spec];
  }

  if (selection.names.length === 0) {
    throw new Error('E2E selection requires at least one suite');
  }

  const explicitOnly = new Set(EXPLICIT_ONLY_SPECS);
  const selected = new Set<string>();
  for (const name of selection.names) {
    const candidates = resolveSuiteCandidates(name)
      .filter((spec) => !explicitOnly.has(spec))
      .filter((spec) => isSpecTargetEligible(target, spec));
    if (candidates.length === 0) {
      throw new UnavailableSuiteError(name, target.id);
    }
    for (const spec of candidates) selected.add(spec);
  }
  return discoverSpecs().filter((spec) => selected.has(spec));
}

export function executionForSpec(spec: string): PrimarySuiteDef['execution'] {
  const normalized = spec.split('\\').join('/');
  const primary = primarySuitesForSpec(normalized)[0];
  if (primary === undefined) {
    throw new Error(
      `E2E spec ${JSON.stringify(spec)} does not belong to a primary suite`,
    );
  }
  if (
    ISOLATED_SPECS.includes(normalized) ||
    ISOLATED_SPEC_DOMAINS.some((dir) => normalized.startsWith(`${dir}/`))
  )
    return 'isolated';
  return PRIMARY_SUITES[primary].execution;
}

function primarySuiteGlob(name: PrimarySuiteName): string {
  return e2eSpec(`${PRIMARY_SUITES[name].dir}/${SPEC_GLOB_SUFFIX}`);
}

function primarySuitePatterns(
  name: PrimarySuiteName,
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): WdioSuiteSpecs | undefined {
  const definition = PRIMARY_SUITES[name] as PrimarySuiteDef;
  if (
    !automationProfileTargets(automationProfile, target) ||
    !targetAllowsEligibility(target, definition)
  ) {
    return undefined;
  }
  const dir = definition.dir;
  const candidates = discoverSpecs().filter(
    (spec) => spec === dir || spec.startsWith(`${dir}/`),
  );
  const excludedSpecs = new Set([
    ...candidates.filter(
      (spec) =>
        EXPLICIT_ONLY_SPECS.includes(spec) ||
        !isSpecProfileEligible(target, automationProfile, spec),
    ),
  ]);
  const isolatedSpecs = candidates.filter(
    (spec) =>
      executionForSpec(spec) === 'isolated' &&
      isSpecProfileEligible(target, automationProfile, spec),
  );
  return buildPrimarySuitePatterns({
    suiteGlob: primarySuiteGlob(name),
    execution: definition.execution,
    excludedSpecs,
    isolatedSpecs,
    resolveSpec: e2eSpec,
  });
}

/**
 * A composed suite that owns one product-test directory. Every such suite
 * answers the same three questions the same way, so the third one states the
 * directory it owns and nothing else.
 */
function domainSuitePatterns(
  dir: string,
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): WdioSuiteSpecs {
  const candidates = discoverSpecs().filter((spec) =>
    spec.startsWith(`${dir}/`),
  );
  const excludedSpecs = new Set(
    candidates.filter(
      (spec) =>
        EXPLICIT_ONLY_SPECS.includes(spec) ||
        !isSpecProfileEligible(target, automationProfile, spec),
    ),
  );
  const isolatedSpecs = candidates.filter(
    (spec) =>
      executionForSpec(spec) === 'isolated' &&
      isSpecProfileEligible(target, automationProfile, spec),
  );
  return buildPrimarySuitePatterns({
    suiteGlob: e2eSpec(`${dir}/${SPEC_GLOB_SUFFIX}`),
    execution: 'resettable',
    excludedSpecs,
    isolatedSpecs,
    resolveSpec: e2eSpec,
  });
}

export function wdioSuitesForTarget(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): Record<string, WdioSuiteSpecs> {
  const editor =
    primarySuitePatterns('editor', target, automationProfile) ?? [];
  const renderer =
    primarySuitePatterns('renderer', target, automationProfile) ?? [];
  const auth = primarySuitePatterns('auth', target, automationProfile) ?? [];
  const teams = primarySuitePatterns('teams', target, automationProfile) ?? [];
  return {
    full: [
      ...editor,
      ...renderer,
      ...auth,
      ...teams,
      ...(primarySuitePatterns('product-access', target, automationProfile) ??
        []),
    ],
    editor,
    components: domainSuitePatterns(
      COMPONENT_SPECS_DIR,
      target,
      automationProfile,
    ),
    creation: domainSuitePatterns(
      CREATION_SPECS_DIR,
      target,
      automationProfile,
    ),
    smoke: [[e2eSpec(FRAME_CREATION_SPEC)]],
    tokens: domainSuitePatterns(TOKEN_SPECS_DIR, target, automationProfile),
    renderer,
    auth,
    teams,
    'product-access':
      primarySuitePatterns('product-access', target, automationProfile) ?? [],
  };
}

export type { WdioSpecEntry, WdioSuiteSpecs } from './suitePatterns.ts';

/** Selected concrete/glob spec entries only; exclusions do not opt a stack into Teams. */
export function specEntriesUseTeams(
  entries: readonly (string | readonly string[])[],
): boolean {
  return entries
    .flatMap((entry) => (typeof entry === 'string' ? [entry] : [...entry]))
    .some(
      (entry) =>
        !entry.startsWith('!') &&
        entry.replaceAll('\\', '/').includes('specs/teams/'),
    );
}

/** Faults are explicit for the maintained pending/native-link cases; other selected runs keep direct transport. */
export function specEntriesUseDocumentTransportFault(
  entries: readonly (string | readonly string[])[],
): boolean {
  return entries
    .flatMap((entry) => (typeof entry === 'string' ? [entry] : [...entry]))
    .some(
      (entry) =>
        !entry.startsWith('!') &&
        ['pending-origins.e2e.ts', 'native-links.e2e.ts'].some((file) =>
          entry.replaceAll('\\', '/').endsWith(`/teams/${file}`),
        ),
    );
}

export function specEntriesUseDistribution(
  entries: readonly (string | readonly string[])[],
): boolean {
  return entries
    .flatMap((entry) => (typeof entry === 'string' ? [entry] : [...entry]))
    .some(
      (entry) =>
        !entry.startsWith('!') &&
        entry.replaceAll('\\', '/').includes('specs/product-access/'),
    );
}
