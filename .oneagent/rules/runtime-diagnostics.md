---
name: 'Runtime diagnostics'
description: 'Collecting structured runtime evidence with Editor Devtools traces (devTrace, the Logs tab)'
globs: 'packages/client/**, packages/renderer/**, apps/web/**, apps/native/src/**'
applyTo: 'packages/client/**, packages/renderer/**, apps/web/**, apps/native/src/**'
paths:
  - "packages/client/**"
  - "packages/renderer/**"
  - "apps/web/**"
  - "apps/native/src/**"
---

# Runtime diagnostics with Editor Devtools

Editor Devtools (development only, `Cmd+Shift+P` / `Ctrl+Shift+P`, **Logs** tab) is the default way to collect structured runtime evidence.

**The trace is OFF until you ask for it**: **Start tracing** installs it, remembered for the tab through reloads. Off, `devTrace(...)` costs one null check and never resolves its details. On, it costs every frame it observes, and history begins at that moment.

1. Add focused `devTrace('<channel>.<event>', () => ({ ...details }))` events at the ownership and state-transition boundaries in question; reuse a domain channel, or add a real one to `DEV_TRACE_CHANNELS`.
2. **Start tracing**, then reproduce through normal interaction.
3. For a window: select channels, **Start**, reproduce, **Stop**, **Copy JSON**. For something that already happened while tracing was on: **Open history**, **Refresh history**, **Copy history JSON**.
4. **Stop tracing** before measuring with the Performance tab, which would otherwise measure the trace.

Payloads stay structured, bounded, JSON-safe and free of secrets; durable diagnostic events outlive one-off console logging.
