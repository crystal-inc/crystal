# AI Chat (⌘J)

In-canvas AI chat panel. Toggle with **⌘J** (Ctrl+J on Windows/Linux), or the
gear icon in the panel header to open settings.

## How it wires up

```
AiChatPanel (UI)
  └── useAIChat()                          core/hooks/useAIChat.ts
        ├── useAiSettingsStore             core/stores/aiSettings.ts  (provider/model/key)
        └── createRenderAgentChatTransport @repo/ai/agent/render-agent
              ├── createLanguageModel(config)        @repo/ai/features/llm/chat
              ├── toAITools(ALL_TOOLS, figma, commit)  (the SAME execution path as runRenderAgent)
              └── DirectChatTransport(ToolLoopAgent)
```

Chat tool calls execute against the **live editor** through the same
`SceneAccess` + labeled `commit` (one `doc.atomic` per mutating tool) used by the
existing render-agent generate flow, so a chat-driven "draw a rectangle" mutates
the real document and lands as undoable steps.

## BYO-key (bring your own key)

Provider keys are **user-entered, client-only**. They live in the
`ai-settings` localStorage store and are injected straight into the in-process
chat transport — they are **never** sent to a server, never read from
`import.meta.env`, never logged. This is distinct from the stock-photo BFF,
which keeps SERVER-side keys server-side and is never exposed to the client.

## Live verification (manual)

The DOM tests mock the transport — they never make a real provider call. To try
live chat end-to-end:

1. Run the app: `pnpm web:dev`.
2. Press **⌘J**, click the gear icon, pick a provider, and paste your own API key
   (e.g. an Anthropic `sk-ant-…` key).
3. Type a prompt and press Enter. The next message uses the key immediately —
   **no restart needed** (Vite HMR keeps the session; the transport rebuilds when
   settings change).

Keys persist in localStorage per provider, so they survive reloads.
