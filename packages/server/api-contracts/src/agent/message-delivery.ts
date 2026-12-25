/**
 * What a message sent while a turn runs does: join that turn (`steer`), or wait for it to end and
 * start the next turn (`queue`).
 */
export type AgentMessageDelivery = 'steer' | 'queue';

/**
 * The one rule. A message for another agent never joins the running agent's turn, however it was
 * sent; any other message goes as the user asked, and steers when they asked for nothing.
 */
export function agentMessageDelivery(
  input: Readonly<{
    requested?: AgentMessageDelivery;
    switchesAgent: boolean;
  }>,
): AgentMessageDelivery {
  return input.switchesAgent ? 'queue' : (input.requested ?? 'steer');
}
