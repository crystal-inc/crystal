# Harness authoring boundary

Shared scenarios use only `createHarness()` and product semantics. A small local platform
difference stays visible and typed in the shared scenario:

```ts
if (target.os === "macos") {
  await app.keyboard.press("Meta+Z");
} else {
  await app.keyboard.press("Control+Z");
}
```

Genuinely different behavior belongs in a platform-named spec such as
`window-management.macos.e2e.ts` or `notifications.ios.e2e.ts`. Empty platform specs and hidden
platform behavior folders are not used.
