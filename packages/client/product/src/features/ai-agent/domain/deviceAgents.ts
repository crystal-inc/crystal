import {
  ACP_AGENT_ID_PREFIX,
  agentIdOfDeviceAdapter,
  parseAgentId,
  type AcpAgentId,
  type AgentCatalog,
  type AgentCatalogEntry,
  type AgentId,
  type AgentModelSummary,
  type ManagedProvider,
} from '@repo/api-contracts';
import { PROVIDER_CONNECTORS } from '../connectors/catalog/definitions';
import { deviceAdapterOf } from './deviceOfferingId';
import { modelPickerChoices } from './modelPickerChoices';

export type DeviceAgentSignIn =
  'signed-in' | 'signed-out' | 'never-signed-in' | 'unknown';

export interface PickerProvider {
  readonly agentId: AgentId;
  readonly adapterId: string;
  /** `providerName`. */
  readonly displayName: string;
  readonly iconUrl?: string;
  readonly signIn: 'signed-in' | 'signed-out';
  /** `modelPickerChoices` of this adapter, catalogue order. */
  readonly models: readonly AgentModelSummary[];
  readonly loginCommand?: string;
  readonly terminalOnly: boolean;
}

/** Whether the agent is an ACP registry agent (it signs in again through `connectAgent`). */
export function isAcpAgentId(agentId: AgentId): agentId is AcpAgentId {
  return parseAgentId(agentId)?.kind === 'acp';
}

/** A provider's name: the catalog's, else its native connector's, else its id. Never a model's. */
export function providerName(
  agentId: AgentId,
  entry: AgentCatalogEntry | undefined,
): string {
  return (
    entry?.displayName ??
    PROVIDER_CONNECTORS.find((connector) => connector.provider === agentId)
      ?.name ??
    agentId
  );
}

const NOT_AUTHENTICATED = 'agent.provider-not-authenticated';

/** Whether an agent was signed in, is signed out, or never was. */
export function deviceAgentSignIn(
  adapterModels: readonly AgentModelSummary[],
  entry: AgentCatalogEntry | undefined,
): DeviceAgentSignIn {
  if (adapterModels.some((model) => model.availability === 'available'))
    return 'signed-in';
  if (
    adapterModels.some((model) => model.unavailableReason === NOT_AUTHENTICATED)
  )
    return entry?.everSignedIn === true ? 'signed-out' : 'never-signed-in';
  return 'unknown';
}

/**
 * The agent signs in only in a terminal: it has a login command and nothing a button can do, no
 * `agent`-kind method and no API-key method.
 */
export function signsInOnlyInTerminal(
  entry: AgentCatalogEntry | undefined,
): boolean {
  return (
    !!entry?.loginCommand &&
    !hasApiKeyMethod(entry) &&
    !entry.signInMethods?.some((method) => method.kind === 'agent')
  );
}

/** The agent can sign in with an API key typed in Settings → Agents. */
export function hasApiKeyMethod(entry: AgentCatalogEntry | undefined): boolean {
  return !!entry?.signInMethods?.some((method) => method.kind === 'api-key');
}

/** A catalog entry of an ACP registry agent. */
export type AcpCatalogEntry = AgentCatalogEntry & { readonly id: AcpAgentId };

export function isAcpCatalogEntry(
  entry: AgentCatalogEntry,
): entry is AcpCatalogEntry {
  return isAcpAgentId(entry.id);
}

export type ReconnectMethod =
  /** Subscription sign-in of a native provider. */
  | Readonly<{ kind: 'native'; provider: ManagedProvider }>
  /** An ACP agent's sign-in; no method means checking it again. */
  | Readonly<{ kind: 'acp'; agentId: AcpAgentId; methodId: string | undefined }>
  | Readonly<{ kind: 'needs-api-key' }>;

/** How Reconnect repeats the agent's last sign-in. */
export function reconnectMethod(
  agentId: AgentId,
  entry: AgentCatalogEntry | undefined,
): ReconnectMethod {
  const last = entry?.lastSignInMethod;
  const parsed = parseAgentId(agentId);
  if (parsed?.kind !== 'acp') {
    return last === 'api'
      ? { kind: 'needs-api-key' }
      : {
          kind: 'native',
          provider: parsed?.provider ?? (agentId as ManagedProvider),
        };
  }
  const acp: AcpAgentId = `${ACP_AGENT_ID_PREFIX}${parsed.registryId}`;
  const methods = entry?.signInMethods ?? [];
  if (last === 'terminal')
    return { kind: 'acp', agentId: acp, methodId: undefined };
  const recorded = methods.find((method) => method.id === last);
  if (recorded) {
    if (recorded.kind === 'api-key') return { kind: 'needs-api-key' };
    return {
      kind: 'acp',
      agentId: acp,
      methodId: recorded.kind === 'agent' ? recorded.id : undefined,
    };
  }
  return {
    kind: 'acp',
    agentId: acp,
    methodId: methods.find((method) => method.kind === 'agent')?.id,
  };
}

/**
 * The id of the connector method Reconnect's last sign-in used, to open an expanded row on: the
 * key method for an agent last signed in with a key (a key is typed, never repeated), the native
 * subscription, or the ACP method itself. Absent when the last sign-in was a check or a terminal.
 */
export function reconnectConnectorMethodId(
  agentId: AgentId,
  entry: AgentCatalogEntry | undefined,
  methods: readonly { readonly id: string; readonly takesApiKey?: true }[],
): string | undefined {
  const method = reconnectMethod(agentId, entry);
  if (method.kind === 'needs-api-key')
    return methods.find((candidate) => candidate.takesApiKey)?.id;
  if (method.kind === 'native') return 'subscription';
  return method.methodId;
}

/** Rail providers: signed in, or signed out after having been signed in. */
export function pickerProviders(
  models: readonly AgentModelSummary[],
  catalog: AgentCatalog | undefined,
  allowedModelIds?: readonly string[],
): readonly PickerProvider[] {
  const byAgent = new Map<
    AgentId,
    { adapterId: string; models: AgentModelSummary[] }
  >();
  for (const model of models) {
    if (model.executionLocation !== 'device') continue;
    const adapterId = deviceAdapterOf(model);
    const agentId = adapterId && agentIdOfDeviceAdapter(adapterId);
    if (!adapterId || !agentId) continue;
    const group = byAgent.get(agentId);
    if (group) group.models.push(model);
    else byAgent.set(agentId, { adapterId, models: [model] });
  }
  const entries = new Map(catalog?.agents.map((entry) => [entry.id, entry]));
  const order = [
    ...(catalog?.agents.map((entry) => entry.id) ?? []),
    ...[...byAgent.keys()].filter((agentId) => !entries.has(agentId)),
  ];
  return order.flatMap((agentId) => {
    const group = byAgent.get(agentId);
    if (!group) return [];
    const entry = entries.get(agentId);
    const signIn = deviceAgentSignIn(group.models, entry);
    if (signIn !== 'signed-in' && signIn !== 'signed-out') return [];
    if (
      allowedModelIds &&
      !group.models.some((model) => allowedModelIds.includes(model.id))
    )
      return [];
    const choices = modelPickerChoices(group.models, allowedModelIds);
    if (signIn === 'signed-in' && choices.length === 0) return [];
    return [
      {
        agentId,
        adapterId: group.adapterId,
        displayName: providerName(agentId, entry),
        ...(entry?.iconUrl ? { iconUrl: entry.iconUrl } : {}),
        signIn,
        models: choices,
        ...(entry?.loginCommand ? { loginCommand: entry.loginCommand } : {}),
        terminalOnly: signsInOnlyInTerminal(entry),
      },
    ];
  });
}

export const PROVIDER_RAIL_THRESHOLD = 2;

/** More than two providers use the two-pane picker. */
export function usesProviderRail(
  providers: readonly { agentId: AgentId }[],
): boolean {
  return providers.length > PROVIDER_RAIL_THRESHOLD;
}
