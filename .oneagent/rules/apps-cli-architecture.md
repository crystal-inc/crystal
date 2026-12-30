---
name: "@crystal/cli architecture"
description: "Architecture and API docs for @crystal/cli"
globs: "apps/cli/**"
applyTo: "apps/cli/**"
paths:
  - "apps/cli/**"
---

# crystal (command line)

The design ⇄ code contract of any project, as one command. It runs the
project with its own command, finds which literal in the code decides which
visible property (`@repo/code-link`), and keeps the design in `.crystal/`
next to the code agreed with it. It never changes the project's source code: where
the design is ahead it says what to change, for you or your coding agent.

```bash
crystal init   [dir] --run "<command with {port}>"   # map the program, write .crystal/
crystal check  [dir]                                 # who is ahead, and what to change; exits 1 when they differ
crystal follow [dir]                                 # code → design
crystal connect [dir] [--stack "<stack>"]            # design first (below)
```

**Design first.** When `.crystal/design.crystal` came before the code,
`connect` runs the program and finds every design layer in what it shows (by
text, colour and box — the code carries no ids). While anything is missing it
prints a brief for whoever writes the code and exits `1`, so any agent can do
the round: pipe `crystal connect --stack "React + Vite"` into a coding agent. Once the
program shows the design, it binds the design as it is — its ids and token
names — to the literals that now decide it, and the contract starts agreed.
The design file is never rewritten.

`--run` is the command that serves the program, with `{port}` for the port it
listens on, e.g. `npm run dev -- --port {port} --strictPort`. It is kept in
`.crystal/crystal.json` (`run`, optional `url` and `viewport`), so `check` in
CI needs no arguments.

What lives in `.crystal/`:

| File             | What                                                                              |
| ---------------- | --------------------------------------------------------------------------------- |
| `crystal.json`   | how the project runs                                                              |
| `design.crystal` | the design, in canonical `.crystal` text — the same file the app opens and saves  |
| `contract.json`  | the last state design and code agreed on, every binding and the live-channel tier |

`check` exits `0` when the linked values are the same in the design and the code, `1`
with a report when either side moved, `2` on a usage or run error. Each difference names the deciding
line. For each change of the design it says which constant to change, to what, in
which file and line, and where else that constant is used that the page does not
show; for a value no single constant expresses it says why. Change the code, or
pipe the output into a coding agent, and run `check` again. Once both show the
same, `follow` records it as agreed, so the next change of one side is not read
as a conflict.

What was added only in the code is not looked for: a layer, or a fill, border,
radius or opacity of a layer that had none. Neither `connect` nor `follow` adds
such a layer to the design.

Some changes of the design are listed as not carried to the code: a hidden,
deleted or added layer, a border, a shadow, a layer styled inside one instance.
Change the code yourself where it should show them. A change leaves the list once
the page shows it; for the ones a page cannot show (marked `*`), run `connect`
again. They never change the exit code, because CI might not pass again whatever
the code does.

A contract this version cannot read (made by another version, or damaged) is
refused before the project runs (exit `2`); `connect` makes a new one from the
design.

`follow` writes nothing for a layer the design no longer shows (its card was
deleted, detached or swapped) or a value it does not set (the size of a layer
inside a component: resize it in the component, then run `connect`). It says how many changes of the code that were, and `check`
keeps listing them.

A command only replaces the text it worked from. When a source or the design is
saved while the project is being compared, `follow` writes nothing and names
the file (exit `2`). `init` never replaces a design that is already
there: `connect` starts from it. Sources and the design must be UTF-8: a file
in another encoding is named and refused (exit `2`), never converted. So is a
`.crystal/` that is a link or holds one for its own files: writing through it would
change another file.

## Ownership

- `src/project.ts` — the project folder: sources by `@repo/code-link/projectFiles` (the rule the app's helper uses too), config and state files.
- `src/nodeHost.ts` — the Node `LinkHost`: private copies in a temporary folder (dependencies symlinked, never copied), the project's own run command on a free port, Chromium capture. The project folder is never changed by a run. Closing the host, also on Ctrl-C, ends the run command with everything it started and removes the copy.
- `src/commands.ts` — the commands over any `LinkHost`.
- `src/main.ts` — arguments and exit codes.

`crystal apply` (design → code) is unfinished and off: it runs only with
`--experimental` and is not in the usage. It alone writes the sources of a project,
each change only after a private copy showed that it does what the design says
and nothing else.

Every comparison runs the program on the live channel at the contract's
`channelTier`, the same copy the app compares and follows live.

## Testing

```bash
pnpm --filter @crystal/cli test
pnpm --filter @crystal/cli check-types
pnpm --filter @crystal/cli lint
```
