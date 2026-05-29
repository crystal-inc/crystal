# Task 0 — Integration Spikes: CONFIRMED facts

All facts below were verified live against the installed versions unless explicitly
marked "NOT verified live". Throwaway experiment code lived under `apps/server/spike/`
and was deleted; only this file + the capture fixture remain.

Installed versions (apps/server):
- `@orpc/contract` 1.14.4 (added to package.json — was not declared, only transitive)
- `@orpc/server` 1.14.4, `@orpc/openapi` 1.14.4, `@orpc/zod` 1.14.4
- `zod` 3.25.76 (v3 — use `ZodToJsonSchemaConverter` from `@orpc/zod`, NOT `/zod4`)
- `fastify` 5.8.5
- `@browserbasehq/sdk` 2.12.0, `playwright` 1.60.0
- `@builder.io/html-to-figma` 0.0.3

---

## Spike A — oRPC contract-first + Fastify v5 + error mapping + OpenAPI  (VERIFIED LIVE)

### Imports (exact)
```ts
import { oc, type ContractRouterClient } from '@orpc/contract'      // contract builder + client type
import { implement, ORPCError, type RouterClient } from '@orpc/server'
import { RPCHandler } from '@orpc/server/fastify'                   // first-class Fastify adapter
import { OpenAPIHandler } from '@orpc/openapi/fastify'              // first-class Fastify adapter
import { OpenAPIGenerator } from '@orpc/openapi'
import { ZodToJsonSchemaConverter } from '@orpc/zod'
import { z } from 'zod'
```
NOTE: `@orpc/contract` is NOT installed by the original scaffold — it had to be added
to `apps/server/package.json` (`"@orpc/contract": "^1.14.4"`). It is the source of `oc`.

### Contract (`oc`)
`oc.input(zodSchema).output(zodSchema)` and chainable `.errors({...})`, `.route({...})`.
A "contract" passed to `implement()` is a plain object map `{ procName: ocProcedure }`
(it can be nested for sub-routers).
```ts
const contract = {
  greet: oc
    .errors({ INPUT_TOO_LONG: { status: 422, message: 'Input too long', data: z.object({ max: z.number() }) } })
    .input(z.object({ name: z.string() }))
    .output(z.object({ greeting: z.string() })),
  echo: oc
    .route({ method: 'POST', path: '/custom/echo' })   // explicit route override
    .input(z.object({ value: z.string() }))
    .output(z.object({ echoed: z.string() })),
}
```

### Contract-first implementation (`implement`)
```ts
const os = implement(contract)            // os is an "implementer"
const router = os.router({
  greet: os.greet.handler(async ({ input, errors, context }) => {
    if (input.name.length > 10) throw errors.INPUT_TOO_LONG({ data: { max: 10 } }) // TYPED error
    if (input.name === 'boom') throw new ORPCError('BAD_REQUEST', { message: 'no booms allowed' })
    return { greeting: `Hello, ${input.name}` }   // type-checked against .output()
  }),
  echo: os.echo.handler(async ({ input }) => ({ echoed: input.value })),
})
```
- `os.<procName>.handler(fn)` returns the implemented procedure.
- `os.router({...})` wraps the map into a `Router`. Pass `router` to the handlers below.
- Handler ctx fields used: `{ input, errors, context }`. `errors.<KEY>(payload)` constructs a
  typed (`defined: true`) ORPCError; `data` is validated against the schema in `.errors()`.
- `errors` keys are pre-built per the `.errors()` map; throwing `new ORPCError('SOME_CODE', ...)`
  with a code NOT in the map yields a generic (`defined: false`) error.

### Mounting on Fastify v5 — FIRST-CLASS ADAPTER EXISTS (use it; no req.raw bridge)
The Fastify adapters take Fastify's `request`/`reply` directly. `.handle()` signature:
```ts
handler.handle(request: FastifyRequest, reply: FastifyReply,
  options?: { prefix?: `/${string}`, context?: T }): Promise<{ matched: boolean }>
```
```ts
const app = Fastify()
const rpcHandler = new RPCHandler(router)      // @orpc/server/fastify
const apiHandler = new OpenAPIHandler(router)  // @orpc/openapi/fastify

app.all('/rpc/*', async (req, reply) => {
  const { matched } = await rpcHandler.handle(req, reply, { prefix: '/rpc', context: {} })
  if (!matched) reply.callNotFound()           // or reply.status(404).send(...)
})
app.all('/api/*', async (req, reply) => {
  const { matched } = await apiHandler.handle(req, reply, { prefix: '/api', context: {} })
  if (!matched) reply.callNotFound()
})
```
- Register on a wildcard route (`'/rpc/*'` / `'/api/*'`) with `app.all(...)`. The adapter
  reads/writes the Fastify reply itself and returns `{ matched }`; if `matched === false` the
  request did not correspond to any procedure (so you 404).
- The handler internally streams the response onto `reply.raw`; do NOT also call `reply.send`
  on a matched request.

### DERIVED route path + method (URL clients hit)
TWO protocols, mounted under different prefixes:

1. **RPC protocol** (`RPCHandler`): always `POST <prefix>/<procKey>` (dot-joined for nested).
   - Wire format: REQUEST body `{"json": <input>}`; RESPONSE body `{"json": <output>}`.
   - `.route()` on the contract is IGNORED by the RPC protocol — path is always the proc key.
   - e.g. `POST /rpc/greet` with body `{"json":{"name":"Ann"}}` -> `200 {"json":{"greeting":"Hello, Ann"}}`

2. **OpenAPI/REST protocol** (`OpenAPIHandler`): plain JSON in/out; path is DERIVED:
   - No `.route()`  -> `POST <prefix>/<procKey>` (e.g. `POST /api/greet`). It is NOT kebab-cased;
     it is the literal procedure key. Default method is POST.
   - With `.route({ method, path })` -> `<method> <prefix><path>` (e.g. `POST /api/custom/echo`).
   - e.g. `POST /api/greet` body `{"name":"Bob"}` -> `200 {"greeting":"Hello, Bob"}`
   - NOTE: with the OpenAPI handler the prefix is STRIPPED then the contract path applied, so
     `/api/echo` 404s but `/api/custom/echo` matches (the `.route` path wins).

> Recommendation for later tasks: pick ONE protocol for the web client. RPC handler gives the
> end-to-end typed `ContractRouterClient` + `RPCLink` ergonomics; OpenAPI handler gives plain
> REST + a real OpenAPI doc. They can coexist on different prefixes (verified both live).

### ERROR MAPPING — `ORPCError` shape + HTTP body  (VERIFIED LIVE)
`new ORPCError(code: string, { message?, status?, data?, cause? })`.
- `code` is the string discriminator; `status` defaults from code (BAD_REQUEST -> 400) but can be set.
- Typed errors via the `.errors()` map: `throw errors.<KEY>({ data })` — sets `defined: true`,
  uses the map's `status`/`message`, validates `data`.

HTTP status mirrors the ORPCError `status` in BOTH protocols.

RPC handler error body (wrapped in `json`):
```jsonc
// typed, status 422:
{"json":{"defined":true,"code":"INPUT_TOO_LONG","status":422,"message":"Input too long","data":{"max":10}}}
// generic ORPCError, status 400:
{"json":{"defined":false,"code":"BAD_REQUEST","status":400,"message":"no booms allowed"}}
// input validation failure (auto), status 400:
{"json":{"defined":false,"code":"BAD_REQUEST","status":400,"message":"Input validation failed",
         "data":{"issues":[{"code":"invalid_type","expected":"string","path":["name"], ...}]}}}
```

OpenAPI handler error body (NO `json` wrapper — the raw object):
```jsonc
// typed, status 422:
{"defined":true,"code":"INPUT_TOO_LONG","status":422,"message":"Input too long","data":{"max":10}}
```

> For mapping our domain `AppError` -> oRPC: throw `new ORPCError(appError.code, { status, message, data })`
> (or define them in `.errors()` for typed-client codegen). Clients/tests assert on
> `{ code, message }` (+ `data`) and the HTTP status. RPC consumers must read `body.json`.

### OpenAPI spec generation  (VERIFIED LIVE)
```ts
const generator = new OpenAPIGenerator({
  schemaConverters: [new ZodToJsonSchemaConverter()],   // zod v3 -> @orpc/zod (NOT /zod4)
})
const spec = await generator.generate(router, { info: { title: 'API', version: '0.0.0' } })
```
- Returns OpenAPI **3.1.1** object (plain JS object). Serve it from any Fastify route.
- `operationId` = procedure key. Paths follow the same derivation as the OpenAPI handler
  (`/greet` for no-route, `/custom/echo` for `.route`). Typed `.errors()` show up as a
  `oneOf` response schema under the error's status code (e.g. `422`).

### Type-level facts (verified via `tsc --noEmit --strict`)
- Web/client type: `ContractRouterClient<typeof contract>` (from `@orpc/contract`).
- Server-side caller type: `RouterClient<typeof router>` (from `@orpc/server`).
- `RouterClient<typeof CONTRACT>` does NOT type-check — it needs the implemented `router`.

---

## Spike B — Browserbase connect  (NOT verified live — needs creds; shapes confirmed from installed SDK types 2.12.0)

Required env vars: `BROWSERBASE_API_KEY`, `BROWSERBASE_PROJECT_ID`. Neither was set in this
environment, so the live round-trip was NOT executed. All field names below are taken from the
installed `@browserbasehq/sdk` 2.12.0 TypeScript definitions (authoritative for the API surface).

### Import + construct
```ts
import Browserbase from '@browserbasehq/sdk'   // default export is the class
// also: import { Browserbase } from '@browserbasehq/sdk'  (named export exists)
import { chromium } from 'playwright'

const bb = new Browserbase({ apiKey: process.env.BROWSERBASE_API_KEY })
// apiKey defaults to process.env['BROWSERBASE_API_KEY'] if omitted.
```

### Create session
```ts
const session = await bb.sessions.create({ projectId: process.env.BROWSERBASE_PROJECT_ID })
```
- `sessions.create(body?: SessionCreateParams)`; `SessionCreateParams.projectId?: string`
  (optional — inferred from API key if omitted). Other optional fields: `browserSettings`,
  `keepAlive`, `proxies`, `region`, `timeout`, `userMetadata`, `extensionId`.
- Returns `SessionCreateResponse` with:
  - **`connectUrl: string`** — "WebSocket URL to connect to the Session" (THIS is the CDP URL).
  - `seleniumRemoteUrl: string`, `signingKey: string`, plus base `Session` fields
    (`id`, `status`, `projectId`, `createdAt`, `expiresAt`, `region`, ...).

### Connect Playwright over CDP
```ts
const browser = await chromium.connectOverCDP(session.connectUrl)
const context = browser.contexts()[0] ?? await browser.newContext()
const page = context.pages()[0] ?? await context.newPage()
await page.goto('https://example.com')
const title = await page.title()
```

### Lifecycle / cleanup
```ts
await browser.close()   // disconnect Playwright
// End the remote session early (avoid extra charges) — status is the only documented value:
await bb.sessions.update(session.id, { status: 'REQUEST_RELEASE', projectId })
```
- `sessions.update(id, { status: 'REQUEST_RELEASE', projectId? })` returns the `Session`.
- Session also auto-ends on its `timeout` / project default timeout.

> Later tasks (Task 12 capture adapter): treat `connectUrl` as the connect string; ALWAYS
> `REQUEST_RELEASE` in a finally block. Verify live once creds are provisioned — the only
> unverified bit is runtime behavior; the field/method names above are from the typed SDK.

---

## Spike C — @builder.io/html-to-figma output + browser symbol  (VERIFIED LIVE)

### Browser dist path + exported symbol
- Browser build: **`@builder.io/html-to-figma/browser`** -> `dist/browser.js`
  (resolve with `require.resolve('@builder.io/html-to-figma/browser')`).
- It is a webpack UMD bundle with `library: 'htmlToFigma'`. When injected via a `<script>`/
  `page.addScriptTag`, it sets a GLOBAL **`window.htmlToFigma`** that is an **OBJECT**, not a
  function. The callable is **`window.htmlToFigma.htmlToFigma`**.
  - Verified: `typeof window.htmlToFigma === 'object'`, `Object.keys` = `['htmlToFigma']`.
  - So Task 9's esbuild/inject layer should expose the function as
    `window.htmlToFigma.htmlToFigma(document.body)` (or re-wrap to a flat global if desired).
- Node/ESM build (`@builder.io/html-to-figma` / `/main`) exports a named `htmlToFigma`
  (and `default`) — but it calls `getComputedStyle`/`document`, so it only runs in a browser
  context (use the browser build inside the page).

### Call signature
```ts
// inside page.evaluate, after addScriptTag({ path: require.resolve('@builder.io/html-to-figma/browser') })
const layers = window.htmlToFigma.htmlToFigma(document.body)
// Real signature (from bundle): htmlToFigma(selector|HTMLElement = 'body', useAutoLayout = false, time = false)
```

### OUTPUT SHAPE — IMPORTANT: it is a FLAT ARRAY, not a nested tree
The return value is `LayerNode[]` (a flat array of siblings). There is NO `children` nesting in
this version's output — every node carries absolute `x/y/width/height`. The FIRST element is the
synthetic root **FRAME** (sized to `window.innerWidth` x `document.documentElement.scrollHeight`),
prepended via `unshift`. Remaining elements are RECTANGLE / TEXT nodes.

Node types seen: `FRAME`, `RECTANGLE`, `TEXT`. (An `<img>` becomes a `RECTANGLE` with an IMAGE
fill and `name: "IMAGE"`; a styled `<div>` becomes a `RECTANGLE` with a SOLID fill + per-corner
radii.)

Per-node fields (observed):
- common: `type`, `x`, `y`, `width`, `height` (numbers, rounded).
- FRAME (root): only `type`, `width`, `height`, `x`, `y`.
- RECTANGLE: `fills`, `topLeftRadius`/`topRightRadius`/`bottomRightRadius`/`bottomLeftRadius`,
  optional `name`.
- TEXT: `characters` (string), `fills`, `fontSize` (number), `fontFamily` (string, raw CSS
  font stack e.g. `"Arial, sans-serif"`).

Fill shapes:
- SOLID: `{ type: "SOLID", color: { r, g, b } /* 0..1 floats */, opacity: number }`
- IMAGE: `{ type: "IMAGE", url: string /* may be a data: URI */, scaleMode: "FILL", imageHash: null }`
  (`imageHash` is null at capture time — Figma assigns it on import; Task 8/9 must upload bytes.)

Example (captured, saved as the fixture):
```jsonc
[
  { "type": "FRAME", "width": 800, "height": 600, "x": 0, "y": 0 },
  { "type": "RECTANGLE", "x": 16, "y": 69, "width": 240, "height": 120,
    "fills": [{ "type": "SOLID", "color": { "r": 0.309, "g": 0.274, "b": 0.898 }, "opacity": 1 }],
    "topLeftRadius": 12, "topRightRadius": 12, "bottomRightRadius": 12, "bottomLeftRadius": 12 },
  { "type": "RECTANGLE", "x": 16, "y": 205, "width": 64, "height": 64,
    "fills": [{ "url": "data:image/png;base64,...", "type": "IMAGE", "scaleMode": "FILL", "imageHash": null }],
    "name": "IMAGE", "topLeftRadius": 0, ... },
  { "type": "TEXT", "x": 16, "y": 16, "width": 173, "height": 36,
    "characters": "Hello Spike",
    "fills": [{ "type": "SOLID", "color": { "r": 0.101, "g": 0.101, "b": 0.101 }, "opacity": 1 }],
    "fontSize": 32, "fontFamily": "Arial, sans-serif" }
]
```

Representative capture saved to:
`apps/server/src/features/capture/__tests__/fixtures/builder-layernode.sample.json`

> Surprise vs plan assumptions: (1) output is a FLAT array, not a node tree — the normalizer
> (Task 8/9) must reconstruct hierarchy from geometry/ordering (or treat it as a flat list under
> the root FRAME). (2) The browser global is `window.htmlToFigma.htmlToFigma` (object.method),
> not a bare function. (3) `imageHash` is `null`; image bytes come from the `url` field.
