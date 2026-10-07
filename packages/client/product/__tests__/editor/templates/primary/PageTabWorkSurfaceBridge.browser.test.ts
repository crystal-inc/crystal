import { afterEach, describe, expect, it, vi } from 'vitest';
import { connectPageTabWorkSurfaceGeometry } from '@/features/editor/templates/primary/page-tabs/PageTabWorkSurfaceBridge';
import type { WorkSurfaceTopExtension } from '@/shared/app-shell';

const disconnects: Array<() => void> = [];

afterEach(() => {
  for (const disconnect of disconnects.splice(0)) disconnect();
  document.body.replaceChildren();
});

async function settleLayout() {
  // Let the initial observer delivery, frame reconciliation and bounded font
  // settling finish before introducing the late sibling change.
  await new Promise((resolve) => setTimeout(resolve, 100));
  for (let index = 0; index < 20; index += 1) {
    await new Promise(requestAnimationFrame);
  }
}

function mountTitlebar() {
  const shell = document.createElement('div');
  shell.style.width = '1000px';
  const titlebar = document.createElement('header');
  titlebar.dataset.editorCanvasTitlebar = '';
  titlebar.style.cssText = 'display:flex;height:42px;align-items:center';
  const workspace = document.createElement('div');
  workspace.style.cssText = 'display:flex;flex:none;align-items:center;gap:4px';
  const back = document.createElement('button');
  back.textContent = 'Back';
  back.style.width = '40px';
  workspace.append(back);
  const strip = document.createElement('div');
  strip.setAttribute('role', 'tablist');
  strip.style.cssText = 'display:flex;margin-left:24px;height:42px';
  const candidate = document.createElement('span');
  candidate.style.cssText = 'display:block;width:118px;height:42px;flex:none';
  candidate.textContent = 'Page 1';
  strip.append(candidate);
  titlebar.append(workspace, strip);
  const frame = document.createElement('div');
  frame.style.cssText = 'width:100%;height:600px';
  shell.append(titlebar, frame);
  document.body.append(shell);

  let geometry: WorkSurfaceTopExtension | null = null;
  const onMeasure = vi.fn();
  disconnects.push(
    connectPageTabWorkSurfaceGeometry(
      candidate,
      frame,
      (next) => {
        geometry = next;
      },
      onMeasure,
    ),
  );
  return {
    workspace,
    onMeasure,
    geometry: () => geometry,
    bounds: () => ({
      left:
        candidate.getBoundingClientRect().left -
        frame.getBoundingClientRect().left,
      width: candidate.getBoundingClientRect().width,
      frameWidth: frame.getBoundingClientRect().width,
    }),
  };
}

describe('page-tab work-surface position tracking', () => {
  it('follows workspace crumbs that appear after the initial measurement settles', async () => {
    const fixture = mountTitlebar();
    await settleLayout();
    const before = fixture.bounds();
    expect(fixture.geometry()?.left).toBe(before.left);

    const crumbs = document.createElement('button');
    crumbs.textContent = "Default's / Untitled";
    crumbs.style.width = '135px';
    fixture.workspace.append(crumbs);
    const after = fixture.bounds();
    expect(after.left).toBeGreaterThan(before.left);
    expect(after.width).toBe(before.width);
    expect(after.frameWidth).toBe(before.frameWidth);

    await vi.waitFor(() => expect(fixture.geometry()?.left).toBe(after.left));
  });

  it('follows entering and leaving workspace rename without a tab or frame resize', async () => {
    const fixture = mountTitlebar();
    const crumbs = document.createElement('button');
    crumbs.textContent = 'Untitled';
    crumbs.style.width = '100px';
    fixture.workspace.append(crumbs);
    await settleLayout();
    const before = fixture.bounds();

    const input = document.createElement('input');
    input.setAttribute('aria-label', 'Workspace name');
    input.value = 'A much longer workspace name';
    input.style.cssText = 'box-sizing:border-box;width:240px';
    crumbs.replaceWith(input);
    const editing = fixture.bounds();
    expect(editing.left).toBeGreaterThan(before.left);
    expect(editing.width).toBe(before.width);
    expect(editing.frameWidth).toBe(before.frameWidth);
    await vi.waitFor(() => expect(fixture.geometry()?.left).toBe(editing.left));
    await settleLayout();

    crumbs.textContent = input.value;
    crumbs.style.width = '200px';
    input.replaceWith(crumbs);
    const renamed = fixture.bounds();
    expect(renamed.left).not.toBe(editing.left);
    await vi.waitFor(() => expect(fixture.geometry()?.left).toBe(renamed.left));
  });

  it('stops measuring once titlebar layout settles and when disconnected', async () => {
    const fixture = mountTitlebar();
    await settleLayout();
    fixture.onMeasure.mockClear();
    await settleLayout();
    expect(fixture.onMeasure).not.toHaveBeenCalled();

    disconnects.pop()?.();
    fixture.workspace.append(document.createTextNode('Late workspace name'));
    await settleLayout();
    expect(fixture.onMeasure).not.toHaveBeenCalled();
  });
});
