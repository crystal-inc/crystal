import {
  agentIdOfDeviceAdapter,
  type AgentCatalog,
  type AgentCatalogEntry,
  type AgentId,
  type AgentModelSummary,
} from '@repo/api-contracts';
import {
  pickerProviders,
  usesProviderRail,
  type PickerProvider,
} from './deviceAgents';
import { PROVIDER_CONNECTORS } from '../connectors/catalog/definitions';
import { deviceAdapterOf, parseDeviceOfferingId } from './deviceOfferingId';
import { modelPickerChoices } from './modelPickerChoices';

/**
 * What the model picker shows, derived in one place: which layout, which
 * providers with their one fix, and whether something needs the user's action.
 * Components only lay the result out.
 */

/** The one way back in: repeat the sign-in, or run a command in a terminal. */
export type SignedOutFix =
  { kind: 'reconnect' } | { kind: 'terminal'; command: string };

export type PickerProviderState =
  | Readonly<{ kind: 'ready' }>
  | Readonly<{ kind: 'signed-out'; fix: SignedOutFix }>
  /** The provider's own words, else generic copy. */
  | Readonly<{ kind: 'unavailable'; message: string }>;

export interface PickerProviderView {
  readonly agentId: AgentId;
  readonly displayName: string;
  readonly iconUrl?: string;
  /** Selectable models, catalogue order. */
  readonly models: readonly AgentModelSummary[];
  readonly state: PickerProviderState;
  /** The "via your … sign-in" note: Claude and Codex only. */
  readonly note?: string;
}

export interface ModelPickerView {
  readonly layout: 'set-up' | 'text-list' | 'rail';
  readonly providers: readonly PickerProviderView[];
  readonly crystalModels: readonly AgentModelSummary[];
  /** The provider whose pane opens first: the selected model's, else the first. */
  readonly initialAgentId: AgentId | null;
  /** The dot on the trigger, and send disabled. */
  readonly needsAction: boolean;
  /** The selected model's name; '' means icon and chevron only. */
  readonly triggerLabel: string;
  readonly triggerIcon: 'device' | 'crystal';
}

const SIGN_IN_NOTES: Readonly<Partial<Record<string, string>>> = {
  claude: 'via your Claude Code sign-in',
  codex: 'via your Codex sign-in',
};

const MISSING_MODEL_MESSAGE =
  'This model is no longer available. Start a new conversation.';

function stateOf(provider: PickerProvider): PickerProviderState {
  if (provider.signIn === 'signed-in') return { kind: 'ready' };
  return {
    kind: 'signed-out',
    fix:
      provider.terminalOnly && provider.loginCommand
        ? { kind: 'terminal', command: provider.loginCommand }
        : { kind: 'reconnect' },
  };
}

function viewOf(provider: PickerProvider): PickerProviderView {
  const note = SIGN_IN_NOTES[provider.agentId];
  return {
    agentId: provider.agentId,
    displayName: provider.displayName,
    ...(provider.iconUrl ? { iconUrl: provider.iconUrl } : {}),
    models: provider.models,
    state: stateOf(provider),
    ...(note ? { note } : {}),
  };
}

/** The provider's own words, else generic copy for the selected model. */
function unavailableMessage(
  selected: AgentModelSummary | undefined,
  entry: AgentCatalogEntry | undefined,
): string {
  return (
    entry?.unavailableMessage ??
    (selected
      ? `${selected.displayName} is unavailable.`
      : MISSING_MODEL_MESSAGE)
  );
}

/** The catalog name, else the native provider's name, else the id. */
function providerName(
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

export function modelPickerView({
  models,
  catalog,
  allowedModelIds,
  selectedModelId,
}: Readonly<{
  models: readonly AgentModelSummary[];
  catalog: AgentCatalog | undefined;
  allowedModelIds?: readonly string[];
  selectedModelId: string;
}>): ModelPickerView {
  const selected = models.find((model) => model.id === selectedModelId);
  const providers = pickerProviders(models, catalog, allowedModelIds).map(
    viewOf,
  );

  const selectedAdapter = selected
    ? deviceAdapterOf(selected)
    : (parseDeviceOfferingId(selectedModelId)?.adapterId ?? null);
  const selectedAgentId =
    selectedAdapter === null ? null : agentIdOfDeviceAdapter(selectedAdapter);
  // D4: a selected model that cannot run puts the reason in its provider's
  // pane. A signed-out provider keeps its fix; an absent one is added.
  if (selectedAgentId && selected?.availability !== 'available') {
    const entry = catalog?.agents.find((agent) => agent.id === selectedAgentId);
    const state: PickerProviderState = {
      kind: 'unavailable',
      message: unavailableMessage(selected, entry),
    };
    const index = providers.findIndex(
      (provider) => provider.agentId === selectedAgentId,
    );
    if (index === -1) {
      const note = SIGN_IN_NOTES[selectedAgentId];
      providers.push({
        agentId: selectedAgentId,
        displayName: providerName(selectedAgentId, entry),
        ...(entry?.iconUrl ? { iconUrl: entry.iconUrl } : {}),
        models: [],
        state,
        ...(note ? { note } : {}),
      });
    } else if (providers[index]!.state.kind === 'ready') {
      providers[index] = { ...providers[index]!, state };
    }
  }

  const crystalModels = modelPickerChoices(
    models.filter((model) => model.executionLocation === 'crystal'),
    allowedModelIds,
  );
  const hasSelection = selectedModelId !== '';
  const layout: ModelPickerView['layout'] =
    providers.length === 0 && crystalModels.length === 0 && !hasSelection
      ? 'set-up'
      : usesProviderRail(providers)
        ? 'rail'
        : 'text-list';

  const selectable =
    crystalModels.length + providers.reduce((n, p) => n + p.models.length, 0);
  const needsAction =
    layout !== 'set-up' &&
    ((selected !== undefined && selected.availability !== 'available') ||
      (hasSelection && selected === undefined) ||
      (!hasSelection &&
        selectable === 0 &&
        providers.some((provider) => provider.state.kind === 'signed-out')));

  const triggerLabel = selected
    ? selected.displayName
    : hasSelection
      ? 'Model unavailable'
      : selectable > 0
        ? 'Choose a model'
        : '';
  const triggerIcon: ModelPickerView['triggerIcon'] = selected
    ? selected.executionLocation === 'device'
      ? 'device'
      : 'crystal'
    : hasSelection
      ? selectedAdapter !== null
        ? 'device'
        : 'crystal'
      : providers.length > 0 || layout === 'set-up'
        ? 'device'
        : 'crystal';

  const initial =
    providers.find((provider) => provider.agentId === selectedAgentId) ??
    providers[0];
  return {
    layout,
    providers,
    crystalModels,
    initialAgentId: initial?.agentId ?? null,
    needsAction,
    triggerLabel,
    triggerIcon,
  };
}
