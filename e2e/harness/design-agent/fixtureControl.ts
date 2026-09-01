export const DESIGN_AGENT_FIXTURE_SCENARIOS = [
  'happy-vertical',
  'slow-first-token',
  'semantic-checkpoint-cadence',
  'stream-disconnect-replay',
  'duplicate-event',
  'sequence-gap',
  'pause-resume',
  'steer-quarantine-late-result',
  'take-over',
  'cancel-before-permit',
  'cancel-after-persisted-commit',
  'validator-timeout',
  'validator-missing',
  'validator-error',
  'repair-ineligible',
  'repair-exhausted',
  'portfolio-zero',
  'portfolio-one',
  'portfolio-many',
  'partial-acceptance',
  'approval-expired',
  'approval-revoked',
  'approval-changed',
  'safe-rebase-rereview',
  'semantic-conflict',
  'lost-commit-response',
  'crash-after-commit-before-projection',
  'outbox-recovery',
  'rollback-preserve-human-edits',
  'rollback-conflict',
  'profile-selection-needs-context',
  'profile-edit-needs-context',
  'profile-repair-needs-context',
  'profile-redesign-needs-context',
  'profile-migrate-needs-context',
  'disabled-integrations',
  'cross-user-access-denied',
  'cross-run-access-denied',
  'cross-workspace-access-denied',
] as const;

export type DesignAgentFixtureScenarioId =
  (typeof DESIGN_AGENT_FIXTURE_SCENARIOS)[number];

export interface DesignAgentFixtureActivationV1 {
  readonly schemaVersion: 1;
  readonly scenarioId: DesignAgentFixtureScenarioId;
  readonly leaseId: string;
  readonly launchUrl: string;
  readonly workspaceId: string;
  readonly documentId: string;
}

export interface DesignAgentFixturePresenceTickV1 {
  readonly presenceOrdinal: number;
  readonly sequence: number;
  readonly observedRunSequence: number;
  readonly durable: false;
  readonly streamClass: 'TELEMETRY';
  readonly emittedAt: string;
}

export interface DesignAgentFixtureObservationV1 {
  readonly schemaVersion: 1;
  readonly scenarioId: DesignAgentFixtureScenarioId;
  readonly leaseId: string;
  readonly state: 'READY' | 'RUNNING' | 'COMPLETED' | 'FAILED';
  readonly providerEffectIdentities: readonly string[];
  readonly canonicalTransactionIds: readonly string[];
  readonly durableSequences: readonly number[];
  readonly presenceTicks: readonly DesignAgentFixturePresenceTickV1[];
  readonly checkpointIds: readonly string[];
  readonly terminalOutcomeCodes: readonly string[];
  readonly auditMarkers: readonly string[];
  readonly disabledWorkerSettlements: Readonly<{
    memory: 'DISABLED';
    designToCode: 'DISABLED';
    codeToDesign: 'DISABLED';
  }>;
}

type FixtureFetch = (request: Request) => Promise<Response>;
type FixtureEnvironment = Readonly<Record<string, string | undefined>>;

export interface DesignAgentFixtureControl {
  activate(
    scenarioId: DesignAgentFixtureScenarioId,
    executionRunId: string,
  ): Promise<DesignAgentFixtureActivationV1>;
  observe(leaseId: string): Promise<DesignAgentFixtureObservationV1>;
}

const ACTIVATION_KEYS = [
  'schemaVersion',
  'scenarioId',
  'leaseId',
  'launchUrl',
  'workspaceId',
  'documentId',
] as const;

const OBSERVATION_KEYS = [
  'schemaVersion',
  'scenarioId',
  'leaseId',
  'state',
  'providerEffectIdentities',
  'canonicalTransactionIds',
  'durableSequences',
  'presenceTicks',
  'checkpointIds',
  'terminalOutcomeCodes',
  'auditMarkers',
  'disabledWorkerSettlements',
] as const;

function object(value: unknown): Readonly<Record<string, unknown>> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : null;
}

function hasExactKeys(
  value: Readonly<Record<string, unknown>>,
  expected: readonly string[],
): boolean {
  const actual = Object.keys(value).toSorted();
  const sortedExpected = [...expected].toSorted();
  return (
    actual.length === sortedExpected.length &&
    actual.every((key, index) => key === sortedExpected[index])
  );
}

function nonEmptyString(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 1_024 &&
    value.trim().length > 0
  );
}

function uniqueStrings(value: unknown): value is readonly string[] {
  return (
    Array.isArray(value) &&
    value.every(nonEmptyString) &&
    new Set(value).size === value.length
  );
}

function isScenarioId(value: unknown): value is DesignAgentFixtureScenarioId {
  return (
    typeof value === 'string' &&
    (DESIGN_AGENT_FIXTURE_SCENARIOS as readonly string[]).includes(value)
  );
}

function loopbackUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    const parsed = new URL(value);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname) &&
      parsed.username === '' &&
      parsed.password === ''
    );
  } catch {
    return false;
  }
}

function parseActivation(
  value: unknown,
  expectedScenarioId: DesignAgentFixtureScenarioId,
): DesignAgentFixtureActivationV1 {
  const candidate = object(value);
  if (
    candidate === null ||
    !hasExactKeys(candidate, ACTIVATION_KEYS) ||
    candidate.schemaVersion !== 1 ||
    candidate.scenarioId !== expectedScenarioId ||
    !isScenarioId(candidate.scenarioId) ||
    !nonEmptyString(candidate.leaseId) ||
    !loopbackUrl(candidate.launchUrl) ||
    !nonEmptyString(candidate.workspaceId) ||
    !nonEmptyString(candidate.documentId)
  ) {
    throw new Error('Invalid design-agent fixture activation');
  }
  return Object.freeze({
    schemaVersion: 1,
    scenarioId: candidate.scenarioId,
    leaseId: candidate.leaseId,
    launchUrl: candidate.launchUrl,
    workspaceId: candidate.workspaceId,
    documentId: candidate.documentId,
  });
}

function increasingSequences(value: unknown): value is readonly number[] {
  if (!Array.isArray(value)) return false;
  let previous = -1;
  for (const sequence of value) {
    if (!Number.isSafeInteger(sequence) || sequence < 0 || sequence <= previous)
      return false;
    previous = sequence;
  }
  return true;
}

function validPresenceTicks(
  value: unknown,
): value is readonly DesignAgentFixturePresenceTickV1[] {
  if (!Array.isArray(value)) return false;
  let previousOrdinal = 0;
  return value.every((entry) => {
    const tick = object(entry);
    if (
      tick === null ||
      !hasExactKeys(tick, [
        'presenceOrdinal',
        'sequence',
        'observedRunSequence',
        'durable',
        'streamClass',
        'emittedAt',
      ]) ||
      !Number.isSafeInteger(tick.presenceOrdinal) ||
      (tick.presenceOrdinal as number) <= previousOrdinal ||
      !Number.isSafeInteger(tick.observedRunSequence) ||
      (tick.observedRunSequence as number) < 0 ||
      tick.sequence !== tick.observedRunSequence ||
      tick.durable !== false ||
      tick.streamClass !== 'TELEMETRY' ||
      !nonEmptyString(tick.emittedAt) ||
      Number.isNaN(Date.parse(tick.emittedAt))
    ) {
      return false;
    }
    previousOrdinal = tick.presenceOrdinal as number;
    return true;
  });
}

function disabledSettlements(
  value: unknown,
): value is DesignAgentFixtureObservationV1['disabledWorkerSettlements'] {
  const candidate = object(value);
  return (
    candidate !== null &&
    hasExactKeys(candidate, ['memory', 'designToCode', 'codeToDesign']) &&
    candidate.memory === 'DISABLED' &&
    candidate.designToCode === 'DISABLED' &&
    candidate.codeToDesign === 'DISABLED'
  );
}

function parseObservation(value: unknown): DesignAgentFixtureObservationV1 {
  const candidate = object(value);
  if (
    candidate === null ||
    !hasExactKeys(candidate, OBSERVATION_KEYS) ||
    candidate.schemaVersion !== 1 ||
    !isScenarioId(candidate.scenarioId) ||
    !nonEmptyString(candidate.leaseId) ||
    !['READY', 'RUNNING', 'COMPLETED', 'FAILED'].includes(
      String(candidate.state),
    ) ||
    !uniqueStrings(candidate.providerEffectIdentities) ||
    !uniqueStrings(candidate.canonicalTransactionIds) ||
    !increasingSequences(candidate.durableSequences) ||
    !validPresenceTicks(candidate.presenceTicks) ||
    !uniqueStrings(candidate.checkpointIds) ||
    !uniqueStrings(candidate.terminalOutcomeCodes) ||
    !uniqueStrings(candidate.auditMarkers) ||
    !disabledSettlements(candidate.disabledWorkerSettlements)
  ) {
    throw new Error('Invalid design-agent fixture observation');
  }
  return Object.freeze({
    schemaVersion: 1,
    scenarioId: candidate.scenarioId,
    leaseId: candidate.leaseId,
    state: candidate.state as DesignAgentFixtureObservationV1['state'],
    providerEffectIdentities: Object.freeze([
      ...candidate.providerEffectIdentities,
    ]),
    canonicalTransactionIds: Object.freeze([
      ...candidate.canonicalTransactionIds,
    ]),
    durableSequences: Object.freeze([...candidate.durableSequences]),
    presenceTicks: Object.freeze(
      candidate.presenceTicks.map((tick) => Object.freeze({ ...tick })),
    ),
    checkpointIds: Object.freeze([...candidate.checkpointIds]),
    terminalOutcomeCodes: Object.freeze([...candidate.terminalOutcomeCodes]),
    auditMarkers: Object.freeze([...candidate.auditMarkers]),
    disabledWorkerSettlements: Object.freeze({
      ...candidate.disabledWorkerSettlements,
    }),
  });
}

async function responseJson(
  response: Response,
  expectedStatus: number,
): Promise<unknown> {
  if (
    response.status !== expectedStatus ||
    !response.headers
      .get('content-type')
      ?.toLowerCase()
      .includes('application/json')
  ) {
    throw new Error(
      `Design-agent fixture control returned HTTP ${response.status}`,
    );
  }
  return response.json();
}

function requiredAuthority(environment: FixtureEnvironment): Readonly<{
  baseUrl: string;
  token: string;
}> {
  const baseUrl = environment.CRYSTAL_DESIGN_AGENT_E2E_CONTROL_URL;
  const token = environment.CRYSTAL_DESIGN_AGENT_E2E_CONTROL_TOKEN;
  if (!loopbackUrl(baseUrl) || !nonEmptyString(token)) {
    throw new Error(
      'Real-stack Design Agent E2E requires CRYSTAL_DESIGN_AGENT_E2E_CONTROL_URL and CRYSTAL_DESIGN_AGENT_E2E_CONTROL_TOKEN',
    );
  }
  const parsed = new URL(baseUrl);
  if (
    parsed.search !== '' ||
    parsed.hash !== '' ||
    !['', '/'].includes(parsed.pathname)
  ) {
    throw new Error('Design-agent E2E control URL must be a loopback origin');
  }
  return { baseUrl: parsed.origin, token };
}

function fixtureRequest(
  authority: Readonly<{ baseUrl: string; token: string }>,
  path: string,
  init: RequestInit,
): Request {
  return new Request(`${authority.baseUrl}${path}`, {
    ...init,
    headers: {
      accept: 'application/json',
      authorization: `Bearer ${authority.token}`,
      ...init.headers,
    },
  });
}

export function createDesignAgentFixtureControl(
  environment: FixtureEnvironment = process.env,
  fetchRequest: FixtureFetch = (input) => globalThis.fetch(input),
): DesignAgentFixtureControl {
  const authority = requiredAuthority(environment);
  const control: DesignAgentFixtureControl = {
    async activate(scenarioId, executionRunId) {
      if (!isScenarioId(scenarioId) || !nonEmptyString(executionRunId)) {
        throw new Error('Invalid design-agent fixture activation request');
      }
      const response = await fetchRequest(
        fixtureRequest(authority, '/v1/design-agent/scenarios', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            schemaVersion: 1,
            scenarioId,
            executionRunId,
          }),
        }),
      );
      return parseActivation(await responseJson(response, 201), scenarioId);
    },
    async observe(leaseId) {
      if (!nonEmptyString(leaseId)) {
        throw new Error('Invalid design-agent fixture lease identity');
      }
      const response = await fetchRequest(
        fixtureRequest(
          authority,
          `/v1/design-agent/scenarios/${encodeURIComponent(leaseId)}`,
          { method: 'GET' },
        ),
      );
      const observation = parseObservation(await responseJson(response, 200));
      if (observation.leaseId !== leaseId) {
        throw new Error('Invalid design-agent fixture observation');
      }
      return observation;
    },
  };
  return Object.freeze(control);
}
