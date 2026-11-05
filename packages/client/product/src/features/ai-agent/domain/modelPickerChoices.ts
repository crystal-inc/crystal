import type { AgentModelSummary } from '@repo/api-contracts';

type ModelVersion = {
  family: string;
  version: readonly number[];
};

type Candidate = ModelVersion & {
  model: AgentModelSummary;
  preference: number;
  snapshot: number;
  displayName: string;
};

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

function runtimeIdentity(model: AgentModelSummary): string {
  if (model.deviceModel) return model.deviceModel.runtimeModelId;
  const device = /^device:(?:claude-code-cli|codex-cli):(.+)$/.exec(model.id);
  return device?.[1] ?? model.id;
}

function modelFamily(
  model: AgentModelSummary,
): Omit<Candidate, 'model'> | null {
  const identity = runtimeIdentity(model);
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
      // Prefer a canonical explicit ID over a dated snapshot, context variant or alias.
      preference: runtime
        ? identity.includes('[')
          ? 1
          : /-\d{8}$/.test(identity)
            ? 2
            : 3
        : 0,
      snapshot: Number(/-(\d{8})(?:\[[^\]]*\])?$/.exec(identity)?.[1] ?? 0),
    };
  }
  const adapter =
    model.deviceModel?.adapterId ?? /^device:([^:]+):/.exec(model.id)?.[1];
  // Claude's CLI also advertises bare family aliases (opus, sonnet, …).
  // Keep an alias alone, but avoid an extra row when explicit releases exist.
  if (
    adapter === 'claude-code-cli' &&
    /^[a-z]+(?:\[[^\]]*\])?$/.test(identity)
  ) {
    return {
      family: `claude-${identity.replace(/\[.*$/, '')}`,
      version: [],
      displayName: model.displayName,
      preference: 0,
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
 * pinned selection. Each provider/location/family gets two releases and one row
 * per release; unfamiliar identities stay available. Discovery order is preserved.
 */
export function modelPickerChoices(
  models: readonly AgentModelSummary[],
): AgentModelSummary[] {
  const groups = new Map<string, Candidate[]>();
  const choices = new Map<AgentModelSummary, AgentModelSummary>();
  for (const model of models) {
    const parsed = modelFamily(model);
    if (!parsed) {
      choices.set(model, model);
      continue;
    }
    const provider =
      model.deviceModel?.adapterId ??
      /^device:([^:]+):/.exec(model.id)?.[1] ??
      parsed.family.split('-')[0];
    const key = `${model.executionLocation}:${provider}:${parsed.family}`;
    let family = groups.get(key);
    if (!family) {
      family = [];
      groups.set(key, family);
    }
    family.push({ model, ...parsed });
  }
  for (const family of groups.values()) {
    const versioned = family.filter(
      (candidate) => candidate.version.length > 0,
    );
    if (!versioned.length) {
      for (const candidate of family)
        choices.set(candidate.model, candidate.model);
      continue;
    }
    const releases = versioned.toSorted(
      (left, right) =>
        compareVersions(right.version, left.version) ||
        right.preference - left.preference ||
        right.snapshot - left.snapshot,
    );
    const retained = releases
      .filter(
        (candidate, index) =>
          index === 0 ||
          compareVersions(candidate.version, releases[index - 1]!.version) !==
            0,
      )
      .slice(0, 2);
    for (const candidate of retained) {
      choices.set(
        candidate.model,
        candidate.displayName === candidate.model.displayName
          ? candidate.model
          : { ...candidate.model, displayName: candidate.displayName },
      );
    }
  }
  return models.flatMap((model) => {
    const choice = choices.get(model);
    return choice ? [choice] : [];
  });
}
