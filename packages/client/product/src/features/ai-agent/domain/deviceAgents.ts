import {
  agentIdOfDeviceAdapter,
  type AgentCatalog,
  type AgentCatalogEntry,
  type AgentId,
  type AgentModelSummary,
} from '@repo/api-contracts';
import { deviceAdapterOf } from './deviceOfferingId';
import { modelPickerChoices } from './modelPickerChoices';

export type DeviceAgentSignIn =
  'signed-in' | 'signed-out' | 'never-signed-in' | 'unknown';

export interface PickerProvider {
  readonly agentId: AgentId;
  readonly adapterId: string;
  /** The catalog name, else the adapter's first model name. */
  readonly displayName: string;
  readonly iconUrl?: string;
  readonly signIn: 'signed-in' | 'signed-out';
  /** `modelPickerChoices` of this adapter, catalogue order. */
  readonly models: readonly AgentModelSummary[];
  readonly loginCommand?: string;
  readonly terminalOnly: boolean;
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

/** The agent signs in only in a terminal: it has a login command and no `agent`-kind method. */
export function signsInOnlyInTerminal(
  entry: AgentCatalogEntry | undefined,
): boolean {
  return (
    !!entry?.loginCommand &&
    !entry.signInMethods?.some((method) => method.kind === 'agent')
  );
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
        displayName: entry?.displayName ?? group.models[0]!.displayName,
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
  providers: readonly PickerProvider[],
): boolean {
  return providers.length > PROVIDER_RAIL_THRESHOLD;
}
