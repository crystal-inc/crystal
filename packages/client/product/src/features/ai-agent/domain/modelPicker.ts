import {
  agentIdOfDeviceAdapter,
  type AgentAvailabilityDiagnostic,
  type AgentCatalog,
  type AgentCatalogEntry,
  type AgentId,
  type AgentModelSummary,
} from '@repo/api-contracts';
import {
  pickerProviders,
  providerName,
  usesProviderRail,
  type PickerProvider,
} from './deviceAgents';
import { deviceAdapterOf, parseDeviceOfferingId } from './deviceOfferingId';
import {
  localModelsExpected,
  localModelsNote,
  type AgentModelCatalogStatus,
} from './aiNotices';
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
  /** The text list's group heading: `Claude` for Claude Code, else `displayName`. */
  readonly heading: string;
  readonly iconUrl?: string;
  /** Selectable models, catalogue order. */
  readonly models: readonly AgentModelSummary[];
  readonly state: PickerProviderState;
  /** The "via your … sign-in" note: Claude and Codex only. */
  readonly note?: string;
}

/** A rail pane: a device provider's, or the `AI Crystal` one. */
export type PickerPane = AgentId | typeof CRYSTAL_PANE;

/** The pane (and rail tile) that lists the AI Crystal models. */
export const CRYSTAL_PANE = 'ai-crystal';

export interface ModelPickerView {
  readonly layout: 'set-up' | 'text-list' | 'rail';
  readonly providers: readonly PickerProviderView[];
  readonly crystalModels: readonly AgentModelSummary[];
  /**
   * The `AI Crystal` group's note: why the selected AI Crystal model cannot run (D4). The group
   * shows for it even with no model to list.
   */
  readonly crystalNote: string | null;
  /** Selectable device models no agent owns (no adapter id), listed flat in the local section. */
  readonly agentlessModels: readonly AgentModelSummary[];
  /** The text list's "on this device" section: whether it shows, and why it is empty. */
  readonly localSection: Readonly<{ visible: boolean; note: string | null }>;
  /** Every model id the picker offers; a pick of anything else is ignored. */
  readonly selectableModelIds: ReadonlySet<string>;
  /** Not usable: the models are loading, or failed to load and there is nothing to pick. */
  readonly inert: boolean;
  /** The provider whose pane opens first: the selected model's, else the first. */
  readonly initialAgentId: AgentId | null;
  /**
   * The rail pane that opens first: the `AI Crystal` pane for a selected AI Crystal model (even
   * one that cannot run), else `initialAgentId`.
   */
  readonly initialPane: PickerPane | null;
  /** The dot on the trigger, and send disabled. */
  readonly needsAction: boolean;
  /**
   * The rail tiles that carry the warning dot: only the panes that hold the reason for the
   * trigger's dot, so a signed-out provider the user is not blocked on stays quiet.
   */
  readonly warningPanes: ReadonlySet<PickerPane>;
  /** The selected model's name; '' means icon and chevron only. */
  readonly triggerLabel: string;
  /** Null: nothing is selected but models exist, so the trigger shows no icon. */
  readonly triggerIcon: 'device' | 'crystal' | null;
}

const SIGN_IN_NOTES: Readonly<Partial<Record<string, string>>> = {
  claude: 'via your Claude Code sign-in',
  codex: 'via your Codex sign-in',
};

/** Text-list headings that differ from the provider's name. */
const HEADINGS: Readonly<Partial<Record<string, string>>> = {
  claude: 'Claude',
};

function headingOf(agentId: AgentId, displayName: string): string {
  return HEADINGS[agentId] ?? displayName;
}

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
    heading: headingOf(provider.agentId, provider.displayName),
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

export function modelPickerView({
  models,
  catalog,
  allowedModelIds,
  selectedModelId,
  status,
  catalogPending = false,
  diagnostics = [],
}: Readonly<{
  models: readonly AgentModelSummary[];
  catalog: AgentCatalog | undefined;
  /** The models' load state: until it is `ready` nothing says an agent is missing. */
  status: AgentModelCatalogStatus;
  /**
   * The agent catalog has not answered yet. Until it has, a signed-out agent looks like one never
   * signed in, so nothing says an agent is missing or needs action, as while the models load.
   */
  catalogPending?: boolean;
  /** Only for the local section's note. */
  diagnostics?: readonly AgentAvailabilityDiagnostic[];
  allowedModelIds?: readonly string[];
  selectedModelId: string;
}>): ModelPickerView {
  const selected = models.find((model) => model.id === selectedModelId);
  const modelsReady = status === 'ready';
  const settled = modelsReady && !catalogPending;
  const hasSelection = selectedModelId !== '';
  const cannotRun = hasSelection && selected?.availability !== 'available';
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
  if (settled && selectedAgentId && cannotRun) {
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
        heading: headingOf(
          selectedAgentId,
          providerName(selectedAgentId, entry),
        ),
        ...(entry?.iconUrl ? { iconUrl: entry.iconUrl } : {}),
        models: [],
        state,
        ...(note ? { note } : {}),
      });
    } else if (providers[index]!.state.kind === 'ready') {
      providers[index] = { ...providers[index]!, state };
    }
  }

  // D4 for a selection no device agent owns: an AI Crystal model's reason goes on the
  // `AI Crystal` group, an agentless device model's on the local section. A missing id without
  // a device adapter is an AI Crystal one, as the trigger's icon says.
  // Only a device agent's state waits for the agent catalog: the reason of an AI Crystal or
  // agentless model comes from the models alone.
  const selectedNote =
    modelsReady && !selectedAgentId && cannotRun
      ? unavailableMessage(selected, undefined)
      : null;
  const crystalNote =
    selected?.executionLocation === 'device' ? null : selectedNote;
  const localNote =
    selected?.executionLocation === 'device' ? selectedNote : null;

  const inProviders = new Set(
    providers.flatMap((provider) => provider.models.map((m) => m.id)),
  );
  const agentlessModels = modelPickerChoices(
    models.filter((model) => model.executionLocation === 'device'),
    allowedModelIds,
  ).filter((model) => !inProviders.has(model.id));
  const localSection = {
    visible: providers.length > 0 || localModelsExpected(models, diagnostics),
    note:
      localNote ??
      (!catalogPending && providers.length === 0 && agentlessModels.length === 0
        ? localModelsNote(models, diagnostics)
        : null),
  };
  const crystalModels = modelPickerChoices(
    models.filter((model) => model.executionLocation === 'crystal'),
    allowedModelIds,
  );
  const selectableModelIds = new Set([
    ...crystalModels.map((model) => model.id),
    ...inProviders,
    ...agentlessModels.map((model) => model.id),
  ]);
  const layout: ModelPickerView['layout'] =
    settled &&
    providers.length === 0 &&
    crystalModels.length === 0 &&
    agentlessModels.length === 0 &&
    !hasSelection
      ? 'set-up'
      : usesProviderRail(providers)
        ? 'rail'
        : 'text-list';

  const selectable = selectableModelIds.size;
  // A selection a device agent owns waits for the agent catalog; one it does not own, and the
  // models' own state, do not.
  const selectionSettled = selectedAgentId ? settled : modelsReady;
  const needsAction =
    modelsReady &&
    layout !== 'set-up' &&
    ((selectionSettled &&
      ((selected !== undefined && selected.availability !== 'available') ||
        (hasSelection && selected === undefined))) ||
      (settled &&
        !hasSelection &&
        selectable === 0 &&
        providers.some((provider) => provider.state.kind === 'signed-out')));

  // The tile whose pane holds the reason for the trigger's dot: the selected model's provider
  // (signed out, or unavailable for its own reason) or the `AI Crystal` group; with nothing
  // selected, the signed-out providers the user could fix.
  const warningPanes = new Set<PickerPane>(
    !needsAction
      ? []
      : hasSelection
        ? selectedAgentId &&
          providers.some((provider) => provider.agentId === selectedAgentId)
          ? [selectedAgentId]
          : !selectedAgentId && crystalNote !== null
            ? [CRYSTAL_PANE]
            : []
        : providers
            .filter((provider) => provider.state.kind === 'signed-out')
            .map((provider) => provider.agentId),
  );

  const triggerLabel = selected
    ? selected.displayName
    : hasSelection
      ? 'Model unavailable'
      : selectable > 0 || status !== 'ready'
        ? 'Choose a model'
        : '';
  // The icon says where the selected model runs. With none selected it shows only when the
  // label is empty (set-up, D1): then it is the way in.
  const triggerIcon: ModelPickerView['triggerIcon'] =
    status !== 'ready'
      ? null
      : selected
        ? selected.executionLocation === 'device'
          ? 'device'
          : 'crystal'
        : hasSelection
          ? selectedAdapter !== null
            ? 'device'
            : 'crystal'
          : triggerLabel === ''
            ? 'device'
            : null;

  const initial =
    providers.find((provider) => provider.agentId === selectedAgentId) ??
    providers[0];
  return {
    layout,
    providers,
    crystalModels,
    crystalNote,
    agentlessModels,
    localSection,
    selectableModelIds,
    inert:
      status === 'loading' ||
      (status === 'error' && selectableModelIds.size === 0),
    initialAgentId: initial?.agentId ?? null,
    initialPane:
      !selectedAgentId &&
      hasSelection &&
      selectedAdapter === null &&
      (crystalNote !== null ||
        crystalModels.some((model) => model.id === selectedModelId))
        ? CRYSTAL_PANE
        : (initial?.agentId ?? null),
    needsAction,
    warningPanes,
    triggerLabel,
    triggerIcon,
  };
}
