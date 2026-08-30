export function debugWorkspacePreview(
  event: string,
  details: Record<string, unknown> = {},
): void {
  const message = `[workspace-preview] ${event} ${JSON.stringify(details)}`;
  // A failed background bake otherwise leaves only a stale card and a durable
  // `failed` manifest. Keep that single failure observable in packaged builds;
  // the high-volume lifecycle trace remains development-only.
  if (event.endsWith('.failed')) {
    console.error(message);
    return;
  }
  // Vite replaces this built-in at compile time; it is not a process env var.
  if (import.meta.env.DEV) console.debug(message);
}
