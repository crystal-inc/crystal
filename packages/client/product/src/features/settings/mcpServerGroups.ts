import type { UserMcpServerStatus } from '@repo/api-contracts';

const providerNames = { claude: 'Claude Code', codex: 'Codex' } as const;

export function groupMcpServers(
  servers: readonly UserMcpServerStatus[],
  disabledIds: readonly string[],
) {
  const disabled = new Set(disabledIds);
  const groups = new Map<string, UserMcpServerStatus[]>();
  for (const server of servers) {
    // Only the helper can compare complete URLs and commands. Older helpers keep separate rows.
    const key = server.groupId ?? server.id;
    const entries = groups.get(key);
    if (entries) entries.push(server);
    else groups.set(key, [server]);
  }
  return Array.from(groups, ([id, entries]) => {
    const { name, transport, host } = entries[0]!;
    const members = entries.map((server) => {
      const enabled = !server.disabledByProvider && !disabled.has(server.id);
      const needsSetup =
        enabled &&
        server.transport === 'remote' &&
        (server.state === 'setup-needed' || server.state === 'signed-out');
      const status = server.disabledByProvider
        ? 'Disabled by provider'
        : !enabled
          ? 'Off'
          : needsSetup
            ? 'Sign in'
            : server.state === 'unavailable'
              ? 'Unavailable'
              : 'Enabled';
      return {
        server,
        enabled,
        needsSetup,
        ready: enabled && server.state === 'ready',
        status,
        label: server.provider ? providerNames[server.provider] : undefined,
      };
    });
    const checked = members.every((m) => m.enabled);
    const mixed = !checked && members.some((m) => m.enabled);
    const blocked = members.filter((m) => m.server.disabledByProvider);
    const unavailable = members.some(
      (m) => m.enabled && m.server.state === 'unavailable',
    );
    const restriction = blocked.length
      ? 'Disabled in ' +
        blocked.map((m) => m.label ?? 'the provider').join(', ') +
        '. Enable it there, then refresh in Crystal.'
      : mixed
        ? 'Enabled in ' +
          members
            .filter((m) => m.enabled)
            .map((m) => m.label)
            .join(', ') +
          '. Turn on the switch to enable all configured providers.'
        : undefined;
    const providers = members.flatMap(({ server, label, status, ready }) =>
      server.provider && label
        ? [{ id: server.id, provider: server.provider, label, status, ready }]
        : [],
    );
    return {
      id,
      name,
      description: transport === 'remote' ? host : 'Local command',
      providers,
      members,
      setup: members.find((m) => m.needsSetup),
      checked,
      mixed,
      blocked: blocked.length > 0,
      restriction,
      unavailable,
    };
  });
}
export type McpServerGroup = ReturnType<typeof groupMcpServers>[number];
