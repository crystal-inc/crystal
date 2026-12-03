import { SPACES_ENABLED } from '@/features/editor/core/editor-tabs/spacesEnabled';
import { createElement, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it } from 'vitest';
import { page, userEvent } from '@vitest/browser/context';
import '@vitest/browser/providers/playwright';
import axios from 'axios';
import { compile } from 'tailwindcss';
import appCss from '@/styles/index.css?raw';
import tailwindCss from 'tailwindcss/index.css?raw';
import themeCss from 'tailwindcss/theme.css?raw';
import preflightCss from 'tailwindcss/preflight.css?raw';
import utilitiesCss from 'tailwindcss/utilities.css?raw';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { installClientHost, type NativeRenderCoreHost } from '@/platform';
import { __resetForMeasurement } from '@/testing';
import { useBootstrapWorkspace } from '@/features/editor/core/workspace/useBootstrapWorkspace';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { WorkspaceSurfaceProvider } from '@/features/editor/core/workspace/WorkspaceSurfaceProvider';
import { WorkspaceRealtimeProvider } from '@/features/editor/core/workspace/WorkspaceRealtimeProvider';
import { RouterProvider } from '@/navigation/RouterProvider';
import { Editor } from '@/features/editor/ui/editor';
import { EditorCanvases } from '@/features/editor/ui/editor/components/EditorCanvases';
import { TopBarPages } from '@/features/editor/templates/primary/TopBarPages';
import { PageTabWorkSurfaceBridge } from '@/features/editor/templates/primary/page-tabs/PageTabWorkSurfaceBridge';
import { usePublishCanvasViewportRect } from '@/features/editor/templates/primary/shell/usePublishCanvasViewportRect';
import { PrimaryToolbar } from '@/features/editor/templates/primary/Toolbar';
import { useZoomKeyboard } from '@/features/editor/core/hooks/useZoomKeyboard';
import { awaitWorkspaceActionsIdle } from '@/features/editor/core/workspace/workspaceActions';
import { isApplePlatform } from '@/shared/utils/keyboard';

let doc: WorkspaceDoc | undefined;
let reactRoot: Root | undefined;
let mountHost: HTMLDivElement | undefined;
let disposeHost: (() => void) | undefined;
let observer: MutationObserver | undefined;
let styles: HTMLStyleElement | undefined;
const originalAdapter = axios.defaults.adapter;

afterEach(async () => {
  reactRoot?.unmount();
  mountHost?.remove();
  observer?.disconnect();
  styles?.remove();
  disposeHost?.();
  await doc?.destroy();
  axios.defaults.adapter = originalAdapter;
  __resetForMeasurement();
});

function DocumentEditor({ doc }: { doc: WorkspaceDoc }) {
  useZoomKeyboard();
  const boot = useBootstrapWorkspace(doc.id, doc);
  if (boot.state !== 'ready')
    return createElement('p', null, `Opening ${doc.id}`);
  const titlebarProps = {
    canvasColor: '#fff',
    children: createElement(
      'div',
      { className: 'flex items-center' },
      createElement(TopBarPages),
    ),
  };
  const content = createElement(
    Editor.Provider,
    null,
    createElement(
      'div',
      { style: { position: 'relative', zIndex: 40 } },
      createElement(PageTabWorkSurfaceBridge, titlebarProps),
      createElement(PrimaryToolbar),
    ),
    createElement(CanvasWorkArea),
  );
  const surfaceProps = { value: boot.surface, children: content };
  const documentProps = {
    value: doc,
    children: createElement(WorkspaceSurfaceProvider, surfaceProps),
  };
  return createElement(
    RouterProvider,
    null,
    createElement(WorkspaceDocProvider, documentProps),
  );
}

function CanvasWorkArea() {
  const ref = usePublishCanvasViewportRect(0);
  return createElement(
    'div',
    { ref, style: { position: 'absolute', inset: 0 } },
    createElement(EditorCanvases, {
      main: createElement(Editor.Canvas),
    }),
  );
}

async function installActualStyles() {
  const sources: Record<string, string> = {
    tailwindcss: tailwindCss,
    './theme.css': themeCss,
    './preflight.css': preflightCss,
    './utilities.css': utilitiesCss,
  };
  // Existing browser project omits Tailwind's app plugin. Compile actual source,
  // including actual mounted utility classes, rather than substituting fixture CSS.
  const compiler = await compile(appCss, {
    loadStylesheet: async (id) => {
      const content = sources[id];
      if (!content) throw new Error(`Unexpected stylesheet ${id}`);
      return { path: id, base: '', content };
    },
  });
  styles = document.createElement('style');
  document.head.append(styles);
  const update = () => {
    const candidates = [...document.querySelectorAll('[class]')].flatMap(
      (el) => [...el.classList],
    );
    const css = compiler.build(candidates);
    if (styles!.textContent !== css) styles!.textContent = css;
  };
  observer = new MutationObserver(update);
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['class'],
  });
  update();
}

function installPublicHost() {
  disposeHost = installClientHost({
    navigation: {
      currentPath: () => '/',
      currentQuery: () => '',
      currentHash: () => '',
      replace() {},
      push() {},
      back() {},
      forward() {},
      subscribe: () => () => {},
    },
    files: {
      save: async () => 'saved',
      pickFiles: async () => ({ status: 'cancelled' }),
      exposesLocalFileReferences: true,
      subscribeLocalFileDrag: async () => () => {},
    },
    renderer: {
      kind: 'native',
      createHost: () =>
        ({
          whenReady: async () => {},
          applyDeltas: () => 0,
          setViewport() {},
          setChrome() {},
          setBackground() {},
          resizeSurface() {},
          setModifier() {},
          setModifierBox() {},
          setModifierCorner() {},
          cleanModifiers() {},
          registerFont() {},
          registerAsset() {},
          registerAnimationClip() {},
          render: () => 0,
          isContextLost: () => false,
          layoutSnapshot: () => null,
          samplePixel: () => null,
          setCanvasActive() {},
          teardown() {},
        }) satisfies NativeRenderCoreHost,
    },
    detachedRenderer: {
      createSession(): never {
        throw new Error('No export requested');
      },
    },
    configureViewport: () => () => {},
    sessionCarrier: { kind: 'cookie' },
  });
  axios.defaults.adapter = async (config) => {
    const name = config.url?.split('/').at(-1)?.split('?')[0];
    if (!name?.endsWith('.ttf'))
      throw new Error(`Unexpected network request ${config.url}`);
    const response = await fetch(`/src/assets/fonts/${name}`);
    if (!response.ok) throw new Error(`Font network ${response.status}`);
    return {
      data: await response.arrayBuffer(),
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    };
  };
}

it.skipIf(!SPACES_ENABLED)(
  'positions actual side PM and clips fresh pointer input to its canvas while keeping interior text editable',
  async () => {
    await page.viewport(1200, 800);
    __resetForMeasurement();
    installPublicHost();
    await installActualStyles();
    doc = await WorkspaceTesting.open({
      workspaceId: `text-pane-${crypto.randomUUID()}`,
    });
    const side = doc.getPage(await doc.addPage('Reference'))!;
    mountHost = document.createElement('div');
    document.body.append(mountHost);
    reactRoot = createRoot(mountHost);
    const realtimeProps: ComponentProps<typeof WorkspaceRealtimeProvider> = {
      documentId: doc.id,
      endpoint: 'wss://crystal.test/realtime/workspace',
      webSocketProtocols: ['crystal-workspace-v2'],
      openDocument: async () => doc!,
      createClient: () => ({
        start: async () => {},
        dispose: async () => {},
        retryConnection: async () => {},
      }),
      children: createElement(DocumentEditor, { doc }),
    };
    reactRoot.render(createElement(WorkspaceRealtimeProvider, realtimeProps));
    await expect.poll(() => document.querySelectorAll('canvas').length).toBe(1);
    await page
      .getByRole('tab', { name: 'Reference' })
      .click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Open in split' }).click();
    await expect.poll(() => document.querySelectorAll('canvas').length).toBe(2);
    const root = [
      ...document.querySelectorAll<HTMLElement>('[data-canvas-view]'),
    ].find((el) => el.dataset.canvasView !== 'main-canvas')!;
    const canvas = root.querySelector('canvas')!;
    await page.getByRole('button', { name: 'Text', exact: true }).click();
    await userEvent.dragAndDrop(canvas, canvas, {
      sourcePosition: { x: 40, y: 400 },
      targetPosition: { x: 350, y: 440 },
    });
    await expect
      .poll(() => root.querySelector('[contenteditable="true"]'))
      .not.toBeNull();
    const pm = root.querySelector<HTMLElement>('[contenteditable="true"]')!;
    await expect.poll(() => document.activeElement === pm).toBe(true);
    await userEvent.type(
      pm,
      'MMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMM',
      { skipClick: true },
    );
    await awaitWorkspaceActionsIdle(doc);
    await expect.poll(() => pm.textContent?.includes('MMMMMMMM')).toBe(true);
    console.log(
      'TEXT_PANE_BEFORE_ZOOM',
      JSON.stringify({
        host: pm.parentElement!.getBoundingClientRect().toJSON(),
        nodes: [...side.sceneGraph.getAllNodes().values()].map((n) => ({
          transform: n.components.transform,
          text: n.components.text?.doc.toString(),
        })),
      }),
    );
    await userEvent.keyboard(
      isApplePlatform ? '{Meta>}+{/Meta}' : '{Control>}+{/Control}',
    );
    const host = pm.parentElement!;
    await expect
      .poll(
        () =>
          host.getBoundingClientRect().left <
          root.getBoundingClientRect().left - 4,
      )
      .toBe(true);
    const pane = root.getBoundingClientRect();
    const text = pm.getBoundingClientRect();
    const outside = {
      x: pane.left - 8,
      y: text.top + Math.min(8, text.height / 2),
    };
    const hit = document.elementFromPoint(outside.x, outside.y);
    console.log(
      'TEXT_PANE_OBSERVATION',
      JSON.stringify({
        dpr: window.devicePixelRatio,
        pane: pane.toJSON(),
        pm: text.toJSON(),
        host: host.getBoundingClientRect().toJSON(),
        position: getComputedStyle(host).position,
        rootOverflow: getComputedStyle(root).overflow,
        hit: hit?.outerHTML.slice(0, 160),
        scroll: [root.scrollLeft, root.scrollTop],
      }),
    );
    await page.screenshot({ path: '/tmp/cry263-text-pane-browser.png' });
    expect(root.contains(hit)).toBe(false);
    // The same real PM remains editable at its visible interior after clipping.
    await userEvent.click(pm, {
      position: { x: pane.left + 12 - text.left, y: 8 },
    });
    await userEvent.type(pm, ' continued', { skipClick: true });
    await awaitWorkspaceActionsIdle(doc);
    await expect.poll(() => pm.textContent?.includes('continued')).toBe(true);
    expect(root.scrollLeft).toBe(0);
    expect(root.scrollTop).toBe(0);
    // The pane boundary moves; the text stays at its screen position and is
    // uncovered or clipped, rather than navigating with the divider.
    const screenLeft = host.getBoundingClientRect().left;
    await page.viewport(1260, 840);
    await expect.poll(() => root.getBoundingClientRect().left).toBe(840);
    expect(
      Math.abs(host.getBoundingClientRect().left - screenLeft),
    ).toBeLessThan(0.5);
    expect(root.scrollLeft).toBe(0);
    expect(root.scrollTop).toBe(0);
    await page.viewport(1200, 800);
    await expect.poll(() => root.getBoundingClientRect().left).toBe(800);
    // The shared separator has a hit target spanning both panes. Pick fresh
    // Main input beyond that real target, while still outside the clipped PM.
    const separator = document.querySelector<HTMLElement>(
      '[role="separator"][aria-label="Resize side canvas"]',
    )!;
    const mainPoint = {
      x: separator.getBoundingClientRect().left - 4,
      y: outside.y,
    };
    const mainTarget = document.elementFromPoint(mainPoint.x, mainPoint.y)!;
    expect(
      mainTarget
        .closest('[data-canvas-view]')
        ?.getAttribute('data-canvas-view'),
    ).toBe('main-canvas');
    const mainRect = mainTarget.getBoundingClientRect();
    await userEvent.click(mainTarget, {
      position: {
        x: mainPoint.x - mainRect.left,
        y: mainPoint.y - mainRect.top,
      },
    });
    await expect
      .poll(() => document.querySelectorAll('[contenteditable="true"]').length)
      .toBe(0);
    expect(side.sceneGraph.getRootIds()).toHaveLength(1);
    expect(
      [...side.sceneGraph.getAllNodes().values()].some((node) =>
        node.components.text?.doc.toString().includes('continued'),
      ),
    ).toBe(true);
  },
);
