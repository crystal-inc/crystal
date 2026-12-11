import type { AgentModelSummary } from '@repo/api-contracts';
import { parseDeviceOfferingId } from './deviceOfferingId';

type ModelVersion = {
  family: string;
  version: readonly number[];
};

type ModelRelease = ModelVersion & {
  preference: number;
  snapshot: number;
  displayName: string;
};

const approvedFamilies: ReadonlyMap<string, readonly string[]> = new Map([
  ['claude-code-cli', ['claude-fable', 'claude-opus', 'claude-sonnet']],
  ['codex-cli', ['gpt-astra', 'gpt-sol', 'gpt-terra']],
  ['google-vertex', ['gemini-carbon', 'gemini-argon', 'gemini-flash']],
]);

function parseVersion(identity: string): ModelVersion | null {
  // Context windows and dated snapshots are variants of a release, not versions.
  const base = identity
    .toLowerCase()
    .replace(/\[[^\]]*\]$/, '')
    .replace(/-\d{8}$/, '');
  const claude = /^claude-([a-z][a-z-]*)-(\d+(?:[.-]\d+)*)$/.exec(base);
  if (claude) {
    return {
      family: `claude-${claude[1]}`,
      version: claude[2]!.split(/[.-]/).map(Number),
    };
  }
  const versionFirst =
    /^([a-z][a-z-]*)-(\d+(?:[.-]\d+)*)(?:-([a-z][a-z-]*))?$/.exec(base);
  if (!versionFirst) return null;
  return {
    family: `${versionFirst[1]}${versionFirst[3] ? `-${versionFirst[3]}` : ''}`,
    version: versionFirst[2]!.split(/[.-]/).map(Number),
  };
}

function runtimeIdentity(model: AgentModelSummary) {
  if (model.deviceModel) {
    return {
      identity: model.deviceModel.runtimeModelId,
      provider: model.deviceModel.adapterId,
    };
  }
  const device = parseDeviceOfferingId(model.id);
  if (device) {
    return { identity: device.runtimeModelId, provider: device.adapterId };
  }
  const vertex = /^crystal:(google-vertex):(.+)$/.exec(model.id);
  return {
    identity: vertex?.[2] ?? model.id,
    provider: vertex?.[1],
  };
}

function modelFamily(
  model: AgentModelSummary,
  identity: string,
  provider?: string,
): ModelRelease | null {
  const runtime = parseVersion(identity);
  const label = parseVersion(
    model.displayName
      .toLowerCase()
      .replace(/\s*\([^)]*\)/g, '')
      .replace(/\s+/g, '-'),
  );
  const parsed = runtime ?? label;
  if (parsed) {
    return {
      ...parsed,
      displayName: label
        ? model.displayName
        : model.displayName.replace(
            /(\s*\(.*)?$/,
            ` ${parsed.version.join('.')}$1`,
          ),
      // Prefer a canonical explicit ID over a dated snapshot or alias, and any
      // of them over a context variant, whether the release came from the ID
      // or from the label.
      preference: identity.includes('[')
        ? 0
        : runtime
          ? /-\d{8}$/.test(identity)
            ? 2
            : 3
          : 1,
      snapshot: Number(/-(\d{8})(?:\[[^\]]*\])?$/.exec(identity)?.[1] ?? 0),
    };
  }
  // Claude's CLI also advertises bare family aliases (opus, sonnet, …).
  // Prefer a concrete release when the CLI reports both forms.
  if (
    provider === 'claude-code-cli' &&
    /^[a-z]+(?:\[[^\]]*\])?$/.test(identity)
  ) {
    return {
      family: `claude-${identity.replace(/\[.*$/, '')}`,
      version: [],
      displayName: model.displayName,
      preference: identity.includes('[') ? 0 : 1,
      snapshot: 0,
    };
  }
  return null;
}

function compareVersions(
  left: readonly number[],
  right: readonly number[],
): number {
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference) return difference;
  }
  return 0;
}

/**
 * Project new picker choices without changing the canonical catalogue or a chat's
 * pinned selection. Keep the latest eligible release of each approved family
 * for managed providers, preserving discovery order and independent providers.
 */
export function modelPickerChoices<Model extends AgentModelSummary>(
  models: readonly Model[],
  allowedModelIds?: readonly string[],
): Model[] {
  const latest = new Map<string, ModelRelease & { model: Model }>();
  const choices = new Map<Model, Model>();
  for (const model of models) {
    if (
      model.availability !== 'available' ||
      (allowedModelIds && !allowedModelIds.includes(model.id))
    )
      continue;
    const { identity, provider } = runtimeIdentity(model);
    const parsed = modelFamily(model, identity, provider);
    const approved = provider ? approvedFamilies.get(provider) : undefined;
    if (!parsed) {
      if (!approved) choices.set(model, model);
      continue;
    }
    if (approved && !approved.includes(parsed.family)) continue;
    const key = `${model.executionLocation}:${provider ?? ''}:${parsed.family}`;
    const current = latest.get(key);
    if (
      !current ||
      (compareVersions(parsed.version, current.version) ||
        parsed.preference - current.preference ||
        parsed.snapshot - current.snapshot) > 0
    )
      latest.set(key, { model, ...parsed });
  }
  for (const { model, displayName } of latest.values()) {
    choices.set(
      model,
      displayName === model.displayName ? model : { ...model, displayName },
    );
  }
  return models.flatMap((model) => {
    const choice = choices.get(model);
    return choice ? [choice] : [];
  });
}
