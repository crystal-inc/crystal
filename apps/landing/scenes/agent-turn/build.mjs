/**
 * The agent section's editor window, built from the real product: the chat
 * column is the product's own AgentChat compounds rendered from the current
 * source (sources/agent-turn.jsx) and styled by the product's stylesheet. The
 * canvas chrome (titlebar, Agents button) is cut at 2× from a capture of the
 * running editor and the design is Crystal's own export of it.
 */
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ID = 'agent-turn';
const here = dirname(fileURLToPath(import.meta.url));
const sources = join(here, 'sources');
const PLACEHOLDER = 'What do you want to create?';
/** What the MCP turn asks of Claude Code. */
const MCP_PROMPT =
  'Design a pricing page for Lumen in Crystal, with three plans and a yearly toggle.';

const html = (value) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');

/**
 * Claude Code in a terminal, during the MCP turn: its welcome, the request,
 * each Crystal tool call as Claude Code prints one (server - tool (MCP) and
 * its arguments, the result under ⎿), its answer, the spinner and the
 * prompt. The calls are the Crystal MCP's own tools with their real
 * arguments. Each line shows from the moment named by data-at (turn.ts).
 */
function terminal() {
  const call = (at, tool, args) =>
    `<div class="cc-line" data-at="${at}"><span class="cc-dot">⏺</span><span class="cc-text"><b>crystal - ${tool} (MCP)</b>(${html(args)})</span></div>`;
  const result = (at, text) =>
    `<div class="cc-line cc-result" data-at="${at}"><span class="cc-elbow">⎿</span><span class="cc-text">${html(text)}</span></div>`;
  return `<div class="terminal" data-prompt="${attribute(MCP_PROMPT)}">
  <div class="terminal-bar"><span class="terminal-lights"><i></i><i></i><i></i></span><span class="terminal-title">~/lumen — claude</span></div>
  <div class="terminal-body">
    <p class="cc-welcome"><span class="cc-mark">✻</span> Welcome to Claude Code · /help for help</p>
    <div class="cc-log">
      <div class="cc-line cc-user" data-at="sent"><span class="cc-text">${html(MCP_PROMPT)}</span></div>
      ${call('read', 'read', 'scope: "page"')}
      ${result('readResult', '{"pages":[{"id":"page-1","name":"Page 1"}],"text":"<Page id="page-1" name="Page 1" />","revision":1}')}
      ${call('edit', 'edit', 'ops: [{"op":"insert","parentId":null,"pageId":"page-1","text":"<Frame id="pricing" name="Pricing — Lumen" layout="column" w={1280} …"}]')}
      ${result('editResult', '{"revision":2,"overriddenByUser":[]}')}
      ${call('look', 'look', 'ids: ["pricing"]')}
      ${result('lookResult', '[Image]')}
      <div class="cc-line" data-at="done"><span class="cc-dot cc-dot-reply">⏺</span><span class="cc-text">Added <b>Pricing — Lumen</b> to Page 1: three plans, Pro highlighted, with a monthly / yearly toggle.</span></div>
    </div>
    <div class="cc-spinner" data-terminal-spinner hidden><span class="cc-mark">✻</span> Working… <span class="cc-muted">(<span data-terminal-clock>0s</span> · esc to interrupt)</span></div>
    <div class="cc-input"><span class="cc-muted">❯</span> <span data-terminal-input></span><span class="cc-caret"></span></div>
    <div class="cc-hint cc-muted">? for shortcuts</div>
  </div>
</div>`;
}

/**
 * Give one rendered moment of the chat what the editor adds in the browser:
 * the composer's ProseMirror document (empty, so its placeholder shows; the
 * scene types into it), and, once the turn is done, the order in which the
 * agent's report arrives.
 */
function prepareStage(JSDOM, name, html) {
  const { document } = new JSDOM(`<body>${html}</body>`).window;
  const editor = document.querySelector('.ai-prompt-editor');
  if (!editor) throw new Error(`The ${name} composer rendered no editor`);
  editor.innerHTML = `<div class="ProseMirror" data-placeholder="${PLACEHOLDER}"><p><br></p></div>`;
  if (name === 'done') {
    const run = document.querySelector('article')?.children[1];
    if (!run) throw new Error('The finished turn rendered no run');
    const [worked, reply, ...actions] = run.children;
    const parts = [
      worked,
      ...[...(reply?.children ?? [])].flatMap((part) =>
        part.tagName === 'UL' || part.tagName === 'OL'
          ? [...part.children]
          : [part],
      ),
      ...actions,
    ];
    parts.forEach((part, index) => {
      part.dataset.step = '';
      part.style.setProperty('--delay', `${index * 180}ms`);
    });
  }
  return `<div class="stage" data-stage="${name}">${document.body.innerHTML}</div>`;
}

const attribute = (value) =>
  value.replaceAll('&', '&amp;').replaceAll('"', '&quot;');

export default async function build(kit) {
  const { JSDOM } = createRequire(join(kit.paths.landing, 'package.json'))(
    'jsdom',
  );

  // 1. The chat column, rendered by the product's components.
  const { data: turn, css: componentCss } = await kit.renderProduct(
    join(sources, 'agent-turn.jsx'),
  );
  const chat =
    turn.header +
    Object.entries(turn.stages)
      .map(([name, html]) => prepareStage(JSDOM, name, html))
      .join('');

  // 2. The product stylesheet, for exactly the classes the chat uses.
  const productCss = await kit.productCss(chat);

  // 3. The scene's script: the kit runtime, the agent's canvas presence and the turn.
  const runtime = await kit.bundleBrowser(join(here, 'scene.ts'));

  // 4. The canvas: Crystal's export of the design and the editor's own chrome.
  const image = (name, source, quality) => {
    const { file, url } = kit.assetPath(ID, `${name}.webp`);
    return kit.webp(source, file, quality).then(() => url);
  };
  const titlebar = await image('titlebar', kit.captures.titlebar, 92);
  const agents = await image('agents', kit.captures.agents, 92);
  const design = await image(
    'design',
    join(sources, 'pricing-lumen@2x.png'),
    90,
  );

  const parts = [0, 1, 2]
    .map(
      (band) =>
        `<img class="design-part" style="--band: ${band}" src="${design}" width="1280" height="775" alt="">`,
    )
    .join('\n          ');
  const body = `<div class="window" data-prompt="${attribute(turn.prompt)}" data-title="${attribute(turn.title)}">
  <div class="bar">
    <img src="${titlebar}" width="520" height="42" alt="">
    ${kit.trafficLights.html()}
    <img src="${agents}" width="80" height="42" alt="">
  </div>
  <div class="body">
    <div class="canvas">
      <div class="design">
        <span class="design-label"><span class="design-label-indicator">${turn.indicator}</span>Pricing — Lumen</span>
        <div class="design-art">
          <div class="design-frame">
            ${parts}
          </div>
        </div>
      </div>
    </div>
    ${terminal()}
    <div class="window-veil"></div>
    <section class="chat" style="background: ${turn.background}; --app-prompt-tray-bg: var(--app-shell-bg); --app-prompt-card-shadow: var(--app-raised-shadow)">${chat}</section>
  </div>
</div>`;

  return kit.writeScene({
    id: ID,
    title: 'Crystal — agent turn',
    css: [
      productCss,
      componentCss,
      runtime.css,
      await kit.trafficLights.css(),
      await readFile(join(here, 'window.css'), 'utf8'),
    ].join('\n'),
    body,
    js: runtime.js,
  });
}
