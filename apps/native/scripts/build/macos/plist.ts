export function plistStringValue(
  plist: string,
  key: string,
): string | undefined {
  const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  return new RegExp(
    `<key>\\s*${escapedKey}\\s*</key>\\s*<string>\\s*([^<]+?)\\s*</string>`,
    'u',
  ).exec(plist)?.[1];
}

/** Override the production URL registration in src-tauri/Info.plist as well as Tauri's defaults. */
export function appIdentityPlist(appName: string, authScheme: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>CFBundleName</key><string>${appName}</string><key>CFBundleDisplayName</key><string>${appName}</string><key>CFBundleURLTypes</key><array><dict><key>CFBundleURLName</key><string>${authScheme}</string><key>CFBundleURLSchemes</key><array><string>${authScheme}</string></array></dict></array></dict></plist>\n`;
}
