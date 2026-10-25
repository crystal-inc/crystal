export function readNativeDownloads(
  value: unknown,
): { architecture: 'aarch64' | 'x86_64'; label: string; url: string }[] {
  if (
    typeof value !== 'object' ||
    value === null ||
    !('platforms' in value) ||
    typeof value.platforms !== 'object' ||
    value.platforms === null
  )
    return [];
  const result: {
    architecture: 'aarch64' | 'x86_64';
    label: string;
    url: string;
  }[] = [];
  for (const architecture of ['aarch64', 'x86_64'] as const) {
    const platform: unknown = Reflect.get(
      value.platforms,
      `darwin-${architecture}`,
    );
    if (
      typeof platform !== 'object' ||
      platform === null ||
      !('installerUrl' in platform) ||
      typeof platform.installerUrl !== 'string'
    )
      continue;
    try {
      const url = new URL(platform.installerUrl);
      if (url.protocol !== 'https:' || url.username || url.password) continue;
      result.push({
        architecture,
        label:
          architecture === 'aarch64'
            ? 'Mac with Apple silicon'
            : 'Mac with Intel',
        url: url.href,
      });
    } catch {
      /* An invalid release field is never a download target. */
    }
  }
  return result;
}
