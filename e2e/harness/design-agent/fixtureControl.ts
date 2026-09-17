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
  readonly actorId: string;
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

export interface DesignAgentFixtureTimingEvidenceV1 {
  readonly heartbeats: readonly Readonly<{
    presenceOrdinal: number;
    scheduledAt: string;
    emittedAt: string;
  }>[];
  readonly connectionDegradedTransitions: readonly Readonly<{
    observedRunSequence: number;
    silenceStartedAt: string;
    connectionDegradedAt: string;
  }>[];
}

export interface DesignAgentFixtureCanonicalEvidenceV1 {
  readonly actorId: string;
  readonly workspaceId: string;
  readonly documentId: string;
  readonly runId: string;
  readonly receipt: Readonly<{
    transactionId: string;
    commitId: string;
    resultVersionId: string;
    canonicalDocumentVersion: number;
    canonicalDocumentHash: string;
    persistenceReceiptId: string;
    authoritativeCommitEventId: string;
    authoritativeCommitHash: string;
    receiptHash: string;
    patchHash: string;
    committedRevision: string;
  }>;
  readonly collaborationObservation: Readonly<{
    transactionId: string;
    workspaceId: string;
    documentId: string;
    committedRevision: string;
    serverSequence: number;
    stateHash: string;
  }>;
  readonly browserObservation: Readonly<{
    transactionId: string;
    actorId: string;
    workspaceId: string;
    documentId: string;
    committedRevision: string;
    serverSequence: number;
    stateHash: string;
    rendererStateHash: string;
  }>;
}

export interface DesignAgentFixtureObservationV1 {
  readonly schemaVersion: 1;
  readonly scenarioId: DesignAgentFixtureScenarioId;
  readonly leaseId: string;
  readonly state: 'READY' | 'RUNNING' | 'COMPLETED' | 'FAILED';
  readonly providerEffects: readonly Readonly<{
    workIdentity: string;
    effectId: string;
  }>[];
  readonly canonicalEvidence: readonly DesignAgentFixtureCanonicalEvidenceV1[];
  readonly durableSequences: readonly number[];
  readonly presenceTicks: readonly DesignAgentFixturePresenceTickV1[];
  readonly timingEvidence: DesignAgentFixtureTimingEvidenceV1;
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
  'actorId',
  'workspaceId',
  'documentId',
] as const;

const OBSERVATION_KEYS = [
  'schemaVersion',
  'scenarioId',
  'leaseId',
  'state',
  'providerEffects',
  'canonicalEvidence',
  'durableSequences',
  'presenceTicks',
  'timingEvidence',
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
    !nonEmptyString(candidate.actorId) ||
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
    actorId: candidate.actorId,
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

const GAP_FREE_HISTORY_SCENARIOS: ReadonlySet<DesignAgentFixtureScenarioId> =
  new Set([
    'happy-vertical',
    'stream-disconnect-replay',
    'duplicate-event',
    'sequence-gap',
  ]);

function validDurableSequences(
  value: unknown,
  scenarioId: DesignAgentFixtureScenarioId,
): value is readonly number[] {
  if (!increasingSequences(value)) return false;
  if (!GAP_FREE_HISTORY_SCENARIOS.has(scenarioId)) return true;
  return (
    value.length >= 2 &&
    value.every(
      (sequence, index) => index === 0 || sequence === value[index - 1]! + 1,
    )
  );
}

function validPresenceTicks(
  value: unknown,
): value is readonly DesignAgentFixturePresenceTickV1[] {
  if (!Array.isArray(value)) return false;
  let previousOrdinal = 0;
  let previousEmittedAt: number | null = null;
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
    const emittedAt = Date.parse(tick.emittedAt as string);
    if (previousEmittedAt !== null) {
      const gap = emittedAt - previousEmittedAt;
      if (gap <= 0 || gap >= 1_000) return false;
    }
    previousOrdinal = tick.presenceOrdinal as number;
    previousEmittedAt = emittedAt;
    return true;
  });
}

function validTimingEvidence(
  value: unknown,
  presenceTicks: readonly DesignAgentFixturePresenceTickV1[],
): value is DesignAgentFixtureTimingEvidenceV1 {
  const candidate = object(value);
  if (
    candidate === null ||
    !hasExactKeys(candidate, ['heartbeats', 'connectionDegradedTransitions']) ||
    !Array.isArray(candidate.heartbeats) ||
    !Array.isArray(candidate.connectionDegradedTransitions)
  ) {
    return false;
  }

  const presenceByOrdinal = new Map(
    presenceTicks.map((tick) => [tick.presenceOrdinal, tick] as const),
  );
  let previousOrdinal = 0;
  let previousScheduledAt: number | null = null;
  for (const entry of candidate.heartbeats) {
    const heartbeat = object(entry);
    if (
      heartbeat === null ||
      !hasExactKeys(heartbeat, [
        'presenceOrdinal',
        'scheduledAt',
        'emittedAt',
      ]) ||
      !Number.isSafeInteger(heartbeat.presenceOrdinal) ||
      (heartbeat.presenceOrdinal as number) <= previousOrdinal ||
      !nonEmptyString(heartbeat.scheduledAt) ||
      !nonEmptyString(heartbeat.emittedAt)
    ) {
      return false;
    }
    const scheduledAt = Date.parse(heartbeat.scheduledAt);
    const emittedAt = Date.parse(heartbeat.emittedAt);
    if (
      Number.isNaN(scheduledAt) ||
      Number.isNaN(emittedAt) ||
      emittedAt < scheduledAt ||
      emittedAt - scheduledAt >= 1_000 ||
      (previousScheduledAt !== null &&
        scheduledAt - previousScheduledAt !== 750)
    ) {
      return false;
    }
    const presence = presenceByOrdinal.get(heartbeat.presenceOrdinal as number);
    if (presence?.emittedAt !== heartbeat.emittedAt) return false;
    previousOrdinal = heartbeat.presenceOrdinal as number;
    previousScheduledAt = scheduledAt;
  }

  for (const entry of candidate.connectionDegradedTransitions) {
    const transition = object(entry);
    if (
      transition === null ||
      !hasExactKeys(transition, [
        'observedRunSequence',
        'silenceStartedAt',
        'connectionDegradedAt',
      ]) ||
      !Number.isSafeInteger(transition.observedRunSequence) ||
      (transition.observedRunSequence as number) < 0 ||
      !nonEmptyString(transition.silenceStartedAt) ||
      !nonEmptyString(transition.connectionDegradedAt)
    ) {
      return false;
    }
    const silenceStartedAt = Date.parse(transition.silenceStartedAt);
    const connectionDegradedAt = Date.parse(transition.connectionDegradedAt);
    const silence = connectionDegradedAt - silenceStartedAt;
    if (
      Number.isNaN(silenceStartedAt) ||
      Number.isNaN(connectionDegradedAt) ||
      silence <= 0 ||
      silence > 900
    ) {
      return false;
    }
  }
  return true;
}

function validProviderEffects(
  value: unknown,
): value is DesignAgentFixtureObservationV1['providerEffects'] {
  if (!Array.isArray(value)) return false;
  const workIdentities = new Set<string>();
  const effectIds = new Set<string>();
  for (const entry of value) {
    const effect = object(entry);
    if (
      effect === null ||
      !hasExactKeys(effect, ['workIdentity', 'effectId']) ||
      !nonEmptyString(effect.workIdentity) ||
      !nonEmptyString(effect.effectId) ||
      workIdentities.has(effect.workIdentity) ||
      effectIds.has(effect.effectId)
    ) {
      return false;
    }
    workIdentities.add(effect.workIdentity);
    effectIds.add(effect.effectId);
  }
  return true;
}

function sha256(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}

function version(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function validCanonicalEvidence(
  value: unknown,
  activation: DesignAgentFixtureActivationV1,
): value is readonly DesignAgentFixtureCanonicalEvidenceV1[] {
  if (!Array.isArray(value)) return false;
  const transactionIds = new Set<string>();
  for (const entry of value) {
    const evidence = object(entry);
    if (
      evidence === null ||
      !hasExactKeys(evidence, [
        'actorId',
        'workspaceId',
        'documentId',
        'runId',
        'receipt',
        'collaborationObservation',
        'browserObservation',
      ]) ||
      evidence.actorId !== activation.actorId ||
      evidence.workspaceId !== activation.workspaceId ||
      evidence.documentId !== activation.documentId ||
      !nonEmptyString(evidence.runId)
    ) {
      return false;
    }
    const receipt = object(evidence.receipt);
    const collaboration = object(evidence.collaborationObservation);
    const browser = object(evidence.browserObservation);
    if (
      receipt === null ||
      !hasExactKeys(receipt, [
        'transactionId',
        'commitId',
        'resultVersionId',
        'canonicalDocumentVersion',
        'canonicalDocumentHash',
        'persistenceReceiptId',
        'authoritativeCommitEventId',
        'authoritativeCommitHash',
        'receiptHash',
        'patchHash',
        'committedRevision',
      ]) ||
      !nonEmptyString(receipt.transactionId) ||
      transactionIds.has(receipt.transactionId) ||
      !nonEmptyString(receipt.commitId) ||
      !nonEmptyString(receipt.resultVersionId) ||
      !version(receipt.canonicalDocumentVersion) ||
      !sha256(receipt.canonicalDocumentHash) ||
      !nonEmptyString(receipt.persistenceReceiptId) ||
      !nonEmptyString(receipt.authoritativeCommitEventId) ||
      !sha256(receipt.authoritativeCommitHash) ||
      !sha256(receipt.receiptHash) ||
      !sha256(receipt.patchHash) ||
      !nonEmptyString(receipt.committedRevision) ||
      collaboration === null ||
      !hasExactKeys(collaboration, [
        'transactionId',
        'workspaceId',
        'documentId',
        'committedRevision',
        'serverSequence',
        'stateHash',
      ]) ||
      collaboration.transactionId !== receipt.transactionId ||
      collaboration.workspaceId !== activation.workspaceId ||
      collaboration.documentId !== activation.documentId ||
      collaboration.committedRevision !== receipt.committedRevision ||
      collaboration.serverSequence !== receipt.canonicalDocumentVersion ||
      collaboration.stateHash !== receipt.canonicalDocumentHash ||
      browser === null ||
      !hasExactKeys(browser, [
        'transactionId',
        'actorId',
        'workspaceId',
        'documentId',
        'committedRevision',
        'serverSequence',
        'stateHash',
        'rendererStateHash',
      ]) ||
      browser.transactionId !== receipt.transactionId ||
      browser.actorId !== activation.actorId ||
      browser.workspaceId !== activation.workspaceId ||
      browser.documentId !== activation.documentId ||
      browser.committedRevision !== receipt.committedRevision ||
      browser.serverSequence !== receipt.canonicalDocumentVersion ||
      browser.stateHash !== receipt.canonicalDocumentHash ||
      browser.rendererStateHash !== receipt.canonicalDocumentHash
    ) {
      return false;
    }
    transactionIds.add(receipt.transactionId);
  }
  return true;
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

function parseObservation(
  value: unknown,
  activation: DesignAgentFixtureActivationV1,
): DesignAgentFixtureObservationV1 {
  const candidate = object(value);
  if (
    candidate === null ||
    !hasExactKeys(candidate, OBSERVATION_KEYS) ||
    candidate.schemaVersion !== 1 ||
    candidate.scenarioId !== activation.scenarioId ||
    !isScenarioId(candidate.scenarioId) ||
    candidate.leaseId !== activation.leaseId ||
    !['READY', 'RUNNING', 'COMPLETED', 'FAILED'].includes(
      String(candidate.state),
    ) ||
    !validProviderEffects(candidate.providerEffects) ||
    !validCanonicalEvidence(candidate.canonicalEvidence, activation) ||
    !validDurableSequences(candidate.durableSequences, candidate.scenarioId) ||
    !validPresenceTicks(candidate.presenceTicks) ||
    !validTimingEvidence(candidate.timingEvidence, candidate.presenceTicks) ||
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
    providerEffects: Object.freeze(
      candidate.providerEffects.map((effect) => Object.freeze({ ...effect })),
    ),
    canonicalEvidence: Object.freeze(
      candidate.canonicalEvidence.map((evidence) =>
        Object.freeze({
          actorId: evidence.actorId,
          workspaceId: evidence.workspaceId,
          documentId: evidence.documentId,
          runId: evidence.runId,
          receipt: Object.freeze({ ...evidence.receipt }),
          collaborationObservation: Object.freeze({
            ...evidence.collaborationObservation,
          }),
          browserObservation: Object.freeze({
            ...evidence.browserObservation,
          }),
        }),
      ),
    ),
    durableSequences: Object.freeze([...candidate.durableSequences]),
    presenceTicks: Object.freeze(
      candidate.presenceTicks.map((tick) => Object.freeze({ ...tick })),
    ),
    timingEvidence: Object.freeze({
      heartbeats: Object.freeze(
        candidate.timingEvidence.heartbeats.map((heartbeat) =>
          Object.freeze({ ...heartbeat }),
        ),
      ),
      connectionDegradedTransitions: Object.freeze(
        candidate.timingEvidence.connectionDegradedTransitions.map(
          (transition) => Object.freeze({ ...transition }),
        ),
      ),
    }),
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
  const activations = new Map<string, DesignAgentFixtureActivationV1>();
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
      const activation = parseActivation(
        await responseJson(response, 201),
        scenarioId,
      );
      activations.set(activation.leaseId, activation);
      return activation;
    },
    async observe(leaseId) {
      if (!nonEmptyString(leaseId)) {
        throw new Error('Invalid design-agent fixture lease identity');
      }
      const activation = activations.get(leaseId);
      if (activation === undefined) {
        throw new Error('Invalid design-agent fixture lease identity');
      }
      const response = await fetchRequest(
        fixtureRequest(
          authority,
          `/v1/design-agent/scenarios/${encodeURIComponent(leaseId)}`,
          { method: 'GET' },
        ),
      );
      const observation = parseObservation(
        await responseJson(response, 200),
        activation,
      );
      if (observation.leaseId !== leaseId) {
        throw new Error('Invalid design-agent fixture observation');
      }
      return observation;
    },
  };
  return Object.freeze(control);
}
