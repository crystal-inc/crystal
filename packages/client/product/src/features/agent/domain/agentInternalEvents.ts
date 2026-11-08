/** Reserved runtime metadata must never become a normal action or chat item. */
export function isInternalAgentTool(name: unknown): boolean {
  return (
    typeof name === 'string' &&
    /(?:^|__|:)(?:record_activity|finish_turn|StructuredOutput)$/.test(name)
  );
}

export function isInternalAgentEvent(payload: {
  kind: string;
  name?: unknown;
}): boolean {
  return (
    payload.kind === 'turn.activity' ||
    (payload.kind.startsWith('tool.') && isInternalAgentTool(payload.name))
  );
}
