# Harness authoring boundary

Shared scenarios use only `createHarness()` and product semantics. A small local
platform difference stays visible and typed in the shared scenario. Prefer an
exhaustive mapping so adding an OS cannot silently inherit another OS's behavior:

```ts
const undoShortcut = {
  web: 'Control+Z',
  macos: 'Meta+Z',
  ios: 'Meta+Z',
  android: 'Control+Z',
} satisfies Record<E2ETarget['os'], string>;

await app.keyboard.press(undoShortcut[target.os]);
```

The suite declares `requires: ["keyboard"]`, so targets without that capability
never select the spec. Genuinely different behavior belongs in a platform-named
spec such as `window-management.macos.e2e.ts` or `notifications.ios.e2e.ts`.
Empty platform specs and hidden platform behavior folders are not used.
