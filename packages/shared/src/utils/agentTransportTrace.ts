import { sha256 } from '../canonicalJson';
import { ACP_REGISTRY_ID_PATTERN } from './acpRegistryId';
import { devTrace, getDevTraceStore } from './devTrace';

const STAGES = [
  'server.tool-result-ready',
  'server.native-turn-done',
  'server.continuation-offered',
  'server.publication-committed',
  'server.publication-response',
  'webview.assignment-received',
  'webview.claim-start',
  'webview.claim-end',
  'webview.started-end',
  'webview.native-execute-dispatched',
  'webview.publication-received',
  'webview.publish-start',
  'webview.publish-end',
  'webview.ack-start',
  'webview.ack-end',
  'webview.assignment-failed',
  'helper.continuation-entered',
  'helper.dynamic-result-written',
  'helper.publication-appended',
  'helper.publication-acknowledged',
  'provider.dynamic-tool-completed',
] as const;
export type AgentTransportStage = (typeof STAGES)[number];
export type AgentTransportMetadata = {
  assignmentId?: string;
  operationId?: string;
  toolCallId?: string;
  turnId?: string;
  adapterId?: string;
  status?: string;
  reason?: string;
  sequence?: number;
  bytes?: number;
  imageCount?: number;
  queueDepth?: number;
};

const ACP_PREFIX = 'acp:';

function isAcpAdapterId(value: string): boolean {
  return (
    value.startsWith(ACP_PREFIX) &&
    ACP_REGISTRY_ID_PATTERN.test(value.slice(ACP_PREFIX.length))
  );
}

/** Fixed diagnostic classifications, never the provider's free-form error text. */
const LABELS = {
  adapterId: ['codex-cli', 'claude-code-cli', 'acp'],
  status: ['completed', 'interrupted', 'failed'],
  reason: [
    'crystal-tools-unavailable',
    'executable-missing',
    'not-authenticated',
    'conversation-unavailable',
    'account-changed',
    'model-rerouted',
    'provider-error',
    'protocol-error',
  ],
} as const;

/** Both the publisher and file sink apply this allowlist, including to foreign trace publishers. */
export function agentTransportLabels(
  metadata: unknown,
): Record<string, string> {
  const labels: Record<string, string> = {};
  if (metadata === null || typeof metadata !== 'object') return labels;
  for (const [key, allowed] of Object.entries(LABELS)) {
    const raw = Object.getOwnPropertyDescriptor(metadata, key)?.value;
    // An ACP agent is traced as the coarse `acp`: a registry id is never a label.
    const value =
      key === 'adapterId' && typeof raw === 'string' && isAcpAdapterId(raw)
        ? 'acp'
        : raw;
    if (typeof value === 'string' && allowed.some((label) => label === value))
      labels[key] = value;
  }
  return labels;
}

export function isAgentTransportStage(
  value: unknown,
): value is AgentTransportStage {
  return typeof value === 'string' && STAGES.some((stage) => stage === value);
}
let clockId: string | undefined;

/** Opt-in, metadata-only transport boundaries; diagnostics must never affect execution. */
export function traceAgentTransport(
  stage: AgentTransportStage,
  metadata?: AgentTransportMetadata,
): void {
  if (!getDevTraceStore()) return;
  try {
    if (!isAgentTransportStage(stage)) return;
    const details: Record<string, string | number | boolean> = {
      stage,
      utcMs: Date.now(),
      monotonicMs: performance.now(),
      clockId: (clockId ??= sha256(
        `${Date.now()}:${performance.now()}:${Math.random()}`,
      ).slice(0, 16)),
    };
    const field = (key: string): unknown =>
      metadata && typeof metadata === 'object'
        ? Object.getOwnPropertyDescriptor(metadata, key)?.value
        : undefined;
    for (const [source, target] of [
      ['assignmentId', 'assignmentKey'],
      ['operationId', 'operationKey'],
      ['toolCallId', 'callKey'],
      ['turnId', 'turnKey'],
    ] as const) {
      const value = field(source);
      if (typeof value === 'string' && value.length > 0 && value.length <= 4096)
        details[target] = sha256(value);
    }
    for (const key of [
      'sequence',
      'bytes',
      'imageCount',
      'queueDepth',
    ] as const) {
      const value = field(key);
      if (
        typeof value === 'number' &&
        Number.isSafeInteger(value) &&
        value >= 0
      )
        details[key] = value;
    }
    Object.assign(details, agentTransportLabels(metadata));
    if (typeof document !== 'undefined') {
      if (
        document.visibilityState === 'visible' ||
        document.visibilityState === 'hidden'
      )
        details.visibilityState = document.visibilityState;
      const focused = document.hasFocus();
      if (typeof focused === 'boolean') details.hasFocus = focused;
    }
    devTrace('design-agent.transport', details);
  } catch {
    /* A diagnostic sink or unavailable platform capability cannot fail a turn. */
  }
}
