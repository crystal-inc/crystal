import type {
  AgentCatalog,
  AgentCatalogEntry,
  AgentModelSummary,
} from '@repo/api-contracts';
import { describe, expect, it } from 'vitest';
import { providerPaneNotice } from '@/features/ai-agent/domain/aiNotices';
import { modelPickerView } from '@/features/ai-agent/domain/modelPicker';

function model(
  id: string,
  displayName: string,
  extra: Partial<AgentModelSummary> = {},
): AgentModelSummary {
  return {
    id,
    displayName,
    executionLocation: 'device',
    availability: 'available',
    ...extra,
  } as AgentModelSummary;
}

const signedOutReason = {
  availability: 'unavailable',
  unavailableReason: 'agent.provider-not-authenticated',
} as Partial<AgentModelSummary>;

const claude = model('device:claude-code-cli:claude-opus-5', 'Claude Opus 5');
const codex = model('device:codex-cli:gpt-sol-5', 'GPT Sol 5');
const gemini = model('device:acp:gemini:pro', 'Gemini Pro');
const opencode = model('device:acp:opencode:big', 'Big', signedOutReason);
const crystal = model('crystal:google-vertex:gemini-flash-3', 'Flash 3', {
  executionLocation: 'crystal',
});

const entries: Record<string, AgentCatalogEntry> = {
  claude: { id: 'claude', displayName: 'Claude Code', tier: 'popular' },
  codex: { id: 'codex', displayName: 'Codex', tier: 'popular' },
  gemini: { id: 'acp:gemini', displayName: 'Gemini CLI', tier: 'popular' },
  opencode: {
    id: 'acp:opencode',
    displayName: 'OpenCode',
    tier: 'popular',
    everSignedIn: true,
    loginCommand: 'opencode acp --login',
  },
} as never;

function catalog(...agents: AgentCatalogEntry[]): AgentCatalog {
  return { registry: 'current', agents } as AgentCatalog;
}

const base = {
  catalog: undefined,
  selectedModelId: '',
  status: 'ready',
} as const;

describe('modelPickerView layout', () => {
  it.each([
    ['empty catalog', [], undefined, '', 'set-up'],
    ['crystal models only', [crystal], undefined, '', 'text-list'],
    [
      '2 native providers',
      [claude, codex],
      catalog(entries.claude!, entries.codex!),
      claude.id,
      'text-list',
    ],
    [
      '2 native + 1 ACP',
      [claude, codex, gemini],
      catalog(entries.claude!, entries.codex!, entries.gemini!),
      claude.id,
      'rail',
    ],
    [
      'unknown selected id on an empty catalog',
      [],
      undefined,
      'device:codex-cli:gone',
      'text-list',
    ],
  ])('%s', (_name, models, cat, selectedModelId, layout) => {
    expect(
      modelPickerView({ ...base, models, catalog: cat, selectedModelId })
        .layout,
    ).toBe(layout);
  });
});

describe('modelPickerView providers', () => {
  it('lists providers in catalogue order with their selectable models', () => {
    const view = modelPickerView({
      ...base,
      models: [gemini, codex, claude],
      catalog: catalog(entries.claude!, entries.codex!, entries.gemini!),
      selectedModelId: codex.id,
    });
    expect(view.providers.map((p) => p.agentId)).toEqual([
      'claude',
      'codex',
      'acp:gemini',
    ]);
    expect(view.providers[1]).toMatchObject({
      displayName: 'Codex',
      models: [codex],
      state: { kind: 'ready' },
    });
    expect(view.initialAgentId).toBe('codex');
  });

  it('opens the first provider when nothing is selected', () => {
    const view = modelPickerView({
      ...base,
      models: [codex, claude],
      catalog: catalog(entries.claude!, entries.codex!),
    });
    expect(view.initialAgentId).toBe('claude');
  });

  it('has no initial provider without providers', () => {
    expect(
      modelPickerView({ ...base, models: [crystal] }).initialAgentId,
    ).toBeNull();
  });

  it('notes only Claude and Codex', () => {
    const view = modelPickerView({
      ...base,
      models: [claude, codex, gemini],
      catalog: catalog(entries.claude!, entries.codex!, entries.gemini!),
    });
    expect(view.providers.map((p) => p.note)).toEqual([
      'via your Claude Code sign-in',
      'via your Codex sign-in',
      undefined,
    ]);
  });

  it('gives a terminal-only signed-out agent its command', () => {
    const view = modelPickerView({
      ...base,
      models: [claude, opencode],
      catalog: catalog(entries.claude!, entries.opencode!),
      selectedModelId: claude.id,
    });
    expect(view.providers[1]).toMatchObject({
      agentId: 'acp:opencode',
      models: [],
      state: {
        kind: 'signed-out',
        fix: { kind: 'terminal', command: 'opencode acp --login' },
      },
    });
  });

  it('gives a button-capable signed-out agent Reconnect', () => {
    const signedOutClaude = model(
      claude.id,
      claude.displayName,
      signedOutReason,
    );
    const view = modelPickerView({
      ...base,
      models: [signedOutClaude],
      catalog: catalog({
        ...entries.claude!,
        everSignedIn: true,
        loginCommand: 'claude login',
        signInMethods: [{ id: 'sub', name: 'Subscription', kind: 'agent' }],
      } as AgentCatalogEntry),
      selectedModelId: claude.id,
    });
    expect(view.providers[0]!.state).toEqual({
      kind: 'signed-out',
      fix: { kind: 'reconnect' },
    });
  });

  it('falls back to Reconnect when a terminal-only agent has no command', () => {
    const view = modelPickerView({
      ...base,
      models: [opencode],
      catalog: catalog({
        ...entries.opencode!,
        loginCommand: undefined,
      } as AgentCatalogEntry),
    });
    expect(view.providers[0]!.state).toEqual({
      kind: 'signed-out',
      fix: { kind: 'reconnect' },
    });
  });
});

describe('modelPickerView selected model (D4, P7)', () => {
  const geminiDown = model(gemini.id, gemini.displayName, {
    availability: 'unavailable',
    unavailableReason: 'agent.process-startup-failed',
  } as Partial<AgentModelSummary>);
  const cat = catalog(entries.claude!, entries.gemini!);

  it('adds the selected model’s provider as unavailable with the provider’s own words', () => {
    const view = modelPickerView({
      ...base,
      models: [claude, geminiDown],
      catalog: catalog(entries.claude!, {
        ...entries.gemini!,
        unavailableMessage: 'Gemini CLI crashed on start.',
      } as AgentCatalogEntry),
      selectedModelId: gemini.id,
    });
    const provider = view.providers.find((p) => p.agentId === 'acp:gemini')!;
    expect(provider.state).toEqual({
      kind: 'unavailable',
      message: 'Gemini CLI crashed on start.',
    });
    expect(provider.models).toEqual([]);
    expect(view.needsAction).toBe(true);
    expect(view.triggerLabel).toBe('Gemini Pro');
    expect(view.initialAgentId).toBe('acp:gemini');
  });

  it('uses generic copy for a known unavailable model without a message', () => {
    const view = modelPickerView({
      ...base,
      models: [claude, geminiDown],
      catalog: cat,
      selectedModelId: gemini.id,
    });
    expect(
      view.providers.find((p) => p.agentId === 'acp:gemini')!.state,
    ).toEqual({ kind: 'unavailable', message: 'Gemini Pro is unavailable.' });
  });

  it('uses the no-longer-available copy for a missing id', () => {
    const view = modelPickerView({
      ...base,
      models: [claude],
      catalog: cat,
      selectedModelId: gemini.id,
    });
    expect(
      view.providers.find((p) => p.agentId === 'acp:gemini')!.state,
    ).toEqual({
      kind: 'unavailable',
      message: 'This model is no longer available. Start a new conversation.',
    });
    expect(view.needsAction).toBe(true);
    expect(view.triggerLabel).toBe('Model unavailable');
  });

  it('keeps a signed-out provider signed-out when its model is selected', () => {
    const view = modelPickerView({
      ...base,
      models: [claude, opencode],
      catalog: catalog(entries.claude!, entries.opencode!),
      selectedModelId: opencode.id,
    });
    expect(
      view.providers.filter((p) => p.agentId === 'acp:opencode'),
    ).toHaveLength(1);
    expect(view.providers[1]!.state.kind).toBe('signed-out');
    expect(view.needsAction).toBe(true);
  });
});

describe('modelPickerView selected model of a provider that is still listed (D4)', () => {
  const cat = catalog(entries.claude!, entries.codex!);
  const retired = 'device:claude-code-cli:claude-opus-4';

  it('shows a missing id in its ready provider, keeping the models', () => {
    const view = modelPickerView({
      ...base,
      models: [claude, codex],
      catalog: cat,
      selectedModelId: retired,
    });
    expect(view.providers[0]).toMatchObject({
      agentId: 'claude',
      displayName: 'Claude Code',
      models: [claude],
      state: {
        kind: 'unavailable',
        message: 'This model is no longer available. Start a new conversation.',
      },
    });
    expect(view.providers[1]!.state.kind).toBe('ready');
    expect(view.needsAction).toBe(true);
    expect(view.initialAgentId).toBe('claude');
  });

  it('shows an unavailable model in its ready provider, with the catalog message first', () => {
    const plan = model(
      'device:claude-code-cli:claude-opus-55',
      'Claude Opus 5.5',
      {
        availability: 'unavailable',
        unavailableReason: 'agent.process-startup-failed',
      } as Partial<AgentModelSummary>,
    );
    const view = modelPickerView({
      ...base,
      models: [claude, plan, codex],
      catalog: cat,
      selectedModelId: plan.id,
    });
    expect(view.providers[0]).toMatchObject({
      models: [claude],
      state: {
        kind: 'unavailable',
        message: 'Claude Opus 5.5 is unavailable.',
      },
    });
    const own = modelPickerView({
      ...base,
      models: [claude, plan, codex],
      catalog: catalog(
        {
          ...entries.claude!,
          unavailableMessage: 'Not available on your current plan.',
        } as AgentCatalogEntry,
        entries.codex!,
      ),
      selectedModelId: plan.id,
    });
    expect(own.providers[0]!.state).toEqual({
      kind: 'unavailable',
      message: 'Not available on your current plan.',
    });
  });

  it('keeps the signed-out fix over a model message', () => {
    const view = modelPickerView({
      ...base,
      models: [claude, opencode],
      catalog: catalog(entries.claude!, entries.opencode!),
      selectedModelId: 'device:acp:opencode:gone',
    });
    expect(view.providers[1]!.state.kind).toBe('signed-out');
  });

  it('does not make a provider unavailable for an available model it filtered out', () => {
    const view = modelPickerView({
      ...base,
      models: [claude, codex],
      catalog: cat,
      allowedModelIds: [codex.id],
      selectedModelId: claude.id,
    });
    expect(view.providers.map((p) => p.agentId)).toEqual(['codex']);
    expect(view.needsAction).toBe(false);
  });

  it('names a provider without a catalog entry by its native name, not its id', () => {
    const view = modelPickerView({
      ...base,
      models: [codex],
      catalog: undefined,
      selectedModelId: retired,
    });
    expect(
      view.providers.find((p) => p.agentId === 'claude')!.displayName,
    ).toBe('Claude Code');
  });
});

describe('modelPickerView needsAction and trigger', () => {
  it.each([
    ['a ready selection', [claude], claude.id, false, 'Claude Opus 5'],
    ['crystal only, nothing chosen', [crystal], '', false, 'Choose a model'],
    ['nothing at all (3.i)', [], '', false, ''],
  ])('%s', (_n, models, selectedModelId, needsAction, triggerLabel) => {
    const view = modelPickerView({
      ...base,
      models,
      catalog: catalog(entries.claude!),
      selectedModelId,
    });
    expect({ n: view.needsAction, l: view.triggerLabel }).toEqual({
      n: needsAction,
      l: triggerLabel,
    });
  });

  it('D1: nothing selectable, nothing selected and a signed-out provider', () => {
    const view = modelPickerView({
      ...base,
      models: [opencode],
      catalog: catalog(entries.opencode!),
    });
    expect(view).toMatchObject({
      layout: 'text-list',
      needsAction: true,
      triggerLabel: '',
      triggerIcon: 'device',
    });
  });

  it('is false in set-up, with the device icon (3.i)', () => {
    const view = modelPickerView({ ...base, models: [] });
    expect(view.needsAction).toBe(false);
    expect(view.triggerIcon).toBe('device');
  });

  it('uses the icon of the selected model’s location', () => {
    expect(
      modelPickerView({
        ...base,
        models: [crystal],
        selectedModelId: crystal.id,
      }).triggerIcon,
    ).toBe('crystal');
    expect(
      modelPickerView({ ...base, models: [claude], selectedModelId: claude.id })
        .triggerIcon,
    ).toBe('device');
  });

  it('respects the allow-list for selectable models', () => {
    const view = modelPickerView({
      ...base,
      models: [claude, codex],
      catalog: catalog(entries.claude!, entries.codex!),
      allowedModelIds: [codex.id],
      selectedModelId: codex.id,
    });
    expect(view.providers.map((p) => p.agentId)).toEqual(['codex']);
  });
});

describe('providerPaneNotice', () => {
  const view = modelPickerView({
    ...base,
    models: [claude, opencode],
    catalog: catalog(entries.claude!, entries.opencode!),
    selectedModelId: claude.id,
  });

  it('is null for a ready provider', () => {
    expect(providerPaneNotice(view.providers[0]!)).toBeNull();
  });

  it('names the command, with no action, for a terminal fix', () => {
    const notice = providerPaneNotice(view.providers[1]!)!;
    expect(notice.message).toBe('You’ve been signed out');
    expect(notice.detail).toBe('Run opencode acp --login in your terminal.');
    expect(notice.action).toBeUndefined();
  });

  it('offers Reconnect only for a button fix', () => {
    const notice = providerPaneNotice({
      ...view.providers[1]!,
      state: { kind: 'signed-out', fix: { kind: 'reconnect' } },
    })!;
    expect(notice.action).toBe('reconnect-agent');
    expect(notice.detail).toBeUndefined();
  });

  it('shows the provider’s message, with no action, when unavailable', () => {
    const notice = providerPaneNotice({
      ...view.providers[0]!,
      state: { kind: 'unavailable', message: 'Gemini Pro is unavailable.' },
    })!;
    expect(notice).toMatchObject({
      severity: 'warning',
      message: 'Gemini Pro is unavailable.',
    });
    expect(notice.action).toBeUndefined();
  });
});

describe('modelPickerView provider names and headings', () => {
  it('names a provider by catalog, then native connector, then id; never by a model', () => {
    const view = modelPickerView({
      ...base,
      models: [claude, codex, gemini],
      catalog: undefined,
    });
    expect(view.providers.map((p) => p.displayName).sort()).toEqual([
      'Claude Code',
      'Codex',
      'acp:gemini',
    ]);
  });

  it('keeps Claude as the heading of Claude Code', () => {
    const view = modelPickerView({
      ...base,
      models: [claude, codex, gemini],
      catalog: catalog(entries.claude!, entries.codex!, entries.gemini!),
    });
    expect(view.providers.map((p) => p.heading)).toEqual([
      'Claude',
      'Codex',
      'Gemini CLI',
    ]);
  });
});

describe('modelPickerView local section and selectable ids', () => {
  const agentless = model('local-1', 'Plain local');
  it('lists device models no agent owns, flat, and offers them', () => {
    const view = modelPickerView({
      ...base,
      models: [agentless, crystal],
    });
    expect(view.layout).toBe('text-list');
    expect(view.agentlessModels.map((m) => m.id)).toEqual(['local-1']);
    expect(view.localSection).toEqual({ visible: true, note: null });
    expect([...view.selectableModelIds].sort()).toEqual(
      ['local-1', crystal.id].sort(),
    );
  });

  it('shows the section with the diagnostic when no device model is offered', () => {
    const view = modelPickerView({
      ...base,
      models: [crystal],
      diagnostics: [
        { code: 'agent.device-required', message: 'Device required' },
      ],
    });
    expect(view.localSection).toEqual({
      visible: true,
      note: 'Available in the Crystal macOS app.',
    });
  });
});

describe('modelPickerView while the models load or fail', () => {
  it.each(['loading', 'error'] as const)(
    '%s: no set-up, today’s trigger, no dot',
    (status) => {
      const view = modelPickerView({ ...base, models: [], status });
      expect(view).toMatchObject({
        layout: 'text-list',
        needsAction: false,
        triggerLabel: 'Choose a model',
        triggerIcon: null,
        inert: true,
      });
    },
  );

  it('an error with models to pick stays usable', () => {
    const view = modelPickerView({
      ...base,
      models: [crystal],
      status: 'error',
    });
    expect(view.inert).toBe(false);
  });

  it('is inert while loading even with models', () => {
    expect(
      modelPickerView({ ...base, models: [crystal], status: 'loading' }).inert,
    ).toBe(true);
  });

  it('does not add an unavailable provider for a selection before the models arrive', () => {
    const view = modelPickerView({
      ...base,
      models: [],
      status: 'loading',
      selectedModelId: claude.id,
    });
    expect(view.providers).toEqual([]);
    expect(view.needsAction).toBe(false);
  });
});

describe('modelPickerView trigger icon', () => {
  it('has none when nothing is selected but models exist', () => {
    expect(
      modelPickerView({ ...base, models: [crystal] }).triggerIcon,
    ).toBeNull();
  });
});

describe('modelPickerView trigger icon before the models arrive', () => {
  it.each(['loading', 'error'] as const)(
    '%s with a conversation model selected: no icon, today’s label',
    (status) => {
      const view = modelPickerView({
        ...base,
        models: [],
        status,
        selectedModelId: claude.id,
      });
      expect(view.triggerLabel).toBe('Model unavailable');
      expect(view.triggerIcon).toBeNull();
    },
  );
});

describe('modelPickerView selected model no device agent owns (D4)', () => {
  const crystalDown = model(crystal.id, crystal.displayName, {
    executionLocation: 'crystal',
    availability: 'unavailable',
  });
  const agentless = model('local-1', 'Plain local');
  const agentlessDown = model('local-1', 'Plain local', {
    availability: 'unavailable',
    unavailableReason: 'agent.process-startup-failed',
  } as Partial<AgentModelSummary>);
  const other = model('crystal:google-vertex:gemini-argon-3', 'Argon 3', {
    executionLocation: 'crystal',
  });

  it('notes an unavailable AI Crystal model on the AI Crystal group', () => {
    const view = modelPickerView({
      ...base,
      models: [crystalDown, other],
      selectedModelId: crystal.id,
    });
    expect(view.crystalNote).toBe('Flash 3 is unavailable.');
    expect(view.crystalModels).toEqual([other]);
    expect(view.needsAction).toBe(true);
  });

  it('notes a missing AI Crystal model on the AI Crystal group, with nothing else to list', () => {
    const view = modelPickerView({
      ...base,
      models: [],
      selectedModelId: 'crystal:google-vertex:retired',
    });
    expect(view.crystalNote).toBe(
      'This model is no longer available. Start a new conversation.',
    );
    expect(view.crystalModels).toEqual([]);
    expect(view.layout).toBe('text-list');
    expect(view.needsAction).toBe(true);
  });

  it('notes an unavailable agentless device model on the local section', () => {
    const view = modelPickerView({
      ...base,
      models: [agentlessDown, crystal],
      selectedModelId: agentless.id,
    });
    expect(view.localSection).toEqual({
      visible: true,
      note: 'Plain local is unavailable.',
    });
    expect(view.crystalNote).toBeNull();
    expect(view.needsAction).toBe(true);
  });

  it('notes nothing for an available selection or a device agent’s model', () => {
    for (const selectedModelId of [crystal.id, agentless.id, gemini.id]) {
      const view = modelPickerView({
        ...base,
        models: [
          crystal,
          agentless,
          model(gemini.id, 'Gemini Pro', {
            availability: 'unavailable',
          }),
        ],
        catalog: catalog(entries.gemini!),
        selectedModelId,
      });
      expect(view.crystalNote).toBeNull();
      expect(view.localSection.note).toBeNull();
    }
  });

  it.each(['loading', 'error'] as const)(
    'notes nothing while the models are %s',
    (status) => {
      const view = modelPickerView({
        ...base,
        models: [],
        status,
        selectedModelId: 'crystal:google-vertex:retired',
      });
      expect(view.crystalNote).toBeNull();
    },
  );
});

describe('modelPickerView while the agent catalog has not answered', () => {
  it('offers no set-up, notes nothing and asks for no action for a signed-out agent', () => {
    const view = modelPickerView({
      ...base,
      models: [opencode],
      catalog: undefined,
      catalogPending: true,
      selectedModelId: opencode.id,
    });
    expect(view.layout).toBe('text-list');
    expect(view.providers).toEqual([]);
    expect(view.needsAction).toBe(false);

    const empty = modelPickerView({
      ...base,
      models: [],
      catalogPending: true,
    });
    expect(empty.layout).toBe('text-list');
    expect(empty.needsAction).toBe(false);
  });

  it('shows the signed-out agent with its fix once the catalog answers', () => {
    const view = modelPickerView({
      ...base,
      models: [opencode],
      catalog: catalog(entries.opencode!),
      selectedModelId: opencode.id,
    });
    expect(view.providers[0]!.state.kind).toBe('signed-out');
    expect(view.needsAction).toBe(true);
  });
});

describe('modelPickerView catalog wait (N1, N2)', () => {
  it('N1: the local section’s note waits for the agent catalog too', () => {
    const pending = modelPickerView({
      ...base,
      models: [opencode],
      catalogPending: true,
      selectedModelId: opencode.id,
    });
    expect(pending.localSection.note).toBeNull();

    const answered = modelPickerView({
      ...base,
      models: [opencode],
      catalog: catalog(entries.opencode!),
      selectedModelId: opencode.id,
    });
    expect(answered.localSection.note).toBeNull();
    expect(answered.providers[0]!.state.kind).toBe('signed-out');
  });

  it('N2: an AI Crystal selection needs action without waiting for the catalog', () => {
    const crystalDown = model(crystal.id, crystal.displayName, {
      executionLocation: 'crystal',
      availability: 'unavailable',
    });
    const view = modelPickerView({
      ...base,
      models: [crystalDown],
      catalogPending: true,
      selectedModelId: crystal.id,
    });
    expect(view.needsAction).toBe(true);
    expect(view.crystalNote).toBe('Flash 3 is unavailable.');
  });

  it('N2: a missing AI Crystal id needs action without waiting for the catalog', () => {
    const view = modelPickerView({
      ...base,
      models: [],
      catalogPending: true,
      selectedModelId: 'crystal:google-vertex:retired',
    });
    expect(view.needsAction).toBe(true);
    expect(view.crystalNote).toBe(
      'This model is no longer available. Start a new conversation.',
    );
  });

  it('N2: an agentless device model needs action without waiting for the catalog', () => {
    const down = model('local-1', 'Plain local', {
      availability: 'unavailable',
      unavailableReason: 'agent.process-startup-failed',
    } as Partial<AgentModelSummary>);
    const view = modelPickerView({
      ...base,
      models: [down],
      catalogPending: true,
      selectedModelId: down.id,
    });
    expect(view.needsAction).toBe(true);
    expect(view.localSection.note).toBe('Plain local is unavailable.');
  });

  it('N2: a device agent’s model still waits for the catalog', () => {
    const view = modelPickerView({
      ...base,
      models: [opencode],
      catalogPending: true,
      selectedModelId: opencode.id,
    });
    expect(view.needsAction).toBe(false);
  });
});

describe('modelPickerView initialPane', () => {
  const down = model(crystal.id, crystal.displayName, {
    executionLocation: 'crystal',
    availability: 'unavailable',
  });
  const three = [claude, codex, gemini];
  const threeCatalog = catalog(
    entries.claude!,
    entries.codex!,
    entries.gemini!,
  );

  it('is the selected device model’s provider', () => {
    const view = modelPickerView({
      ...base,
      models: three,
      catalog: threeCatalog,
      selectedModelId: codex.id,
    });
    expect(view.initialPane).toBe('codex');
  });

  it('is the AI Crystal pane for a selected AI Crystal model', () => {
    const view = modelPickerView({
      ...base,
      models: [...three, crystal],
      catalog: threeCatalog,
      selectedModelId: crystal.id,
    });
    expect(view.initialPane).toBe('ai-crystal');
    expect(view.initialAgentId).toBe('claude');
  });

  it('is the AI Crystal pane when the selected AI Crystal model cannot run', () => {
    const view = modelPickerView({
      ...base,
      models: [...three, down],
      catalog: threeCatalog,
      selectedModelId: crystal.id,
    });
    expect(view.initialPane).toBe('ai-crystal');
  });

  it('is the first provider with nothing selected, and null with no provider', () => {
    expect(
      modelPickerView({ ...base, models: three, catalog: threeCatalog })
        .initialPane,
    ).toBe('claude');
    expect(modelPickerView({ ...base, models: [] }).initialPane).toBeNull();
  });
});

describe('modelPickerView warningPanes', () => {
  const three = [claude, codex, gemini];
  const threeCatalog = catalog(
    entries.claude!,
    { ...entries.codex!, everSignedIn: true },
    entries.gemini!,
  );
  const codexOut = model(codex.id, codex.displayName, signedOutReason);

  it('is empty while nothing needs action, even with a signed-out provider', () => {
    const view = modelPickerView({
      ...base,
      models: [claude, codexOut, gemini],
      catalog: threeCatalog,
      selectedModelId: claude.id,
    });
    expect(view.needsAction).toBe(false);
    expect(view.warningPanes.size).toBe(0);
  });

  it('is the selected model’s provider, signed out or unavailable', () => {
    const signedOut = modelPickerView({
      ...base,
      models: [claude, codexOut, gemini],
      catalog: threeCatalog,
      selectedModelId: codex.id,
    });
    expect([...signedOut.warningPanes]).toEqual(['codex']);

    const unavailable = modelPickerView({
      ...base,
      models: [
        model(claude.id, claude.displayName, { availability: 'unavailable' }),
        codex,
        gemini,
      ],
      catalog: threeCatalog,
      selectedModelId: claude.id,
    });
    expect([...unavailable.warningPanes]).toEqual(['claude']);
  });

  it('is the AI Crystal pane for an AI Crystal model that cannot run', () => {
    const view = modelPickerView({
      ...base,
      models: [
        ...three,
        model(crystal.id, crystal.displayName, {
          executionLocation: 'crystal',
          availability: 'unavailable',
        }),
      ],
      catalog: threeCatalog,
      selectedModelId: crystal.id,
    });
    expect([...view.warningPanes]).toEqual(['ai-crystal']);
  });

  it('is the signed-out providers when nothing is selectable or selected', () => {
    const view = modelPickerView({
      ...base,
      models: [model(claude.id, claude.displayName, signedOutReason), codexOut],
      catalog: catalog(
        { ...entries.claude!, everSignedIn: true },
        { ...entries.codex!, everSignedIn: true },
      ),
    });
    expect(view.needsAction).toBe(true);
    expect([...view.warningPanes].sort()).toEqual(['claude', 'codex']);
  });

  it('is empty for an unavailable agentless model (no tile holds its reason)', () => {
    const down = model('local-1', 'Plain local', {
      availability: 'unavailable',
      unavailableReason: 'agent.process-startup-failed',
    } as Partial<AgentModelSummary>);
    const view = modelPickerView({
      ...base,
      models: [...three, down],
      catalog: threeCatalog,
      selectedModelId: down.id,
    });
    expect(view.needsAction).toBe(true);
    expect(view.warningPanes.size).toBe(0);
  });
});
