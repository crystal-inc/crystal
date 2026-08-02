export function debugWorkspacePreview(
  event: string,
  details: Record<string, unknown> = {},
): void {
  // Vite replaces this built-in at compile time; it is not a process env var.
  // eslint-disable-next-line turbo/no-undeclared-env-vars
  if (!import.meta.env.DEV) return;
  console.debug(`[workspace-preview] ${event} ${JSON.stringify(details)}`);
}
