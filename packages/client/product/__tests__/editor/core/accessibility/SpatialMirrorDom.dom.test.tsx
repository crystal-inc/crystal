import type { AccessibleSceneNode } from '@repo/engine/accessibility';
import { transformAffine } from '@repo/engine/geometry';
import { describe, expect, it, vi } from 'vitest';
import { SpatialMirrorDom } from '@/features/editor/core/accessibility/SpatialMirrorDom';
import {
  evaluateCssTransform,
  expectAffineEqual,
  MIRROR_AFFINE_CASES,
} from './_mirrorAffine';

const rectangle = {
  id: 'rect-1',
  parentId: null,
  name: 'Movable rectangle',
  role: 'img',
  hidden: false,
  disabled: false,
  selected: false,
  editing: false,
  textEditable: false,
  clipsChildren: false,
  localTransform: { x: 200, y: 200, width: 100, height: 80, rotation: 15 },
} as const satisfies AccessibleSceneNode;

/**
 * Absolute tolerances on a matrix component. Both sides are computed here in
 * double precision and no text rounding happens in between — the mirror writes
 * every digit and this spec parses them back — so basis and translation get the
 * same bound, several orders of magnitude under accumulated rounding and several
 * more under the O(1) gap any real disagreement opens.
 */
const MATRIX_TOLERANCE = { basis: 1e-9, translation: 1e-9 };

function element(host: ParentNode, selector: string): HTMLElement {
  const match = host.querySelector<HTMLElement>(selector);
  expect(match).not.toBeNull();
  if (!match) throw new Error(`Expected ${selector}`);
  return match;
}

describe('SpatialMirrorDom', () => {
  it('exposes the scene graph as a multiselectable tree with valid nested treeitem ownership', () => {
    const host = document.createElement('div');
    const mirror = new SpatialMirrorDom(host);
    const parent = {
      ...rectangle,
      id: 'parent',
      name: 'Parent',
      role: 'group',
    } as const;
    const child = {
      ...rectangle,
      id: 'child',
      parentId: parent.id,
      name: 'Child',
    } as const;

    mirror.upsert(parent);
    mirror.upsert(child);

    const root = element(host, '[data-canvas-accessibility-root]');
    const scene = element(root, '[data-canvas-accessibility-scene]');
    const parentElement = mirror.getElement(parent.id)!;
    const childElement = mirror.getElement(child.id)!;
    const childGroup = parentElement.querySelector<HTMLElement>(':scope > [role="group"]');

    expect(root.getAttribute('role')).toBe('main');
    expect(root.getAttribute('aria-label')).toBe('Canvas');
    expect(scene.getAttribute('role')).toBe('tree');
    expect(scene.getAttribute('aria-label')).toBe('Canvas scene');
    expect(scene.getAttribute('aria-multiselectable')).toBe('true');
    expect(parentElement.getAttribute('role')).toBe('treeitem');
    expect(parentElement.getAttribute('aria-roledescription')).toBe('group');
    expect(parentElement.getAttribute('aria-selected')).toBe('false');
    expect(parentElement.getAttribute('aria-expanded')).toBe('true');
    expect(childGroup).not.toBeNull();
    expect(childGroup?.parentElement).toBe(parentElement);
    expect(childElement.parentElement).toBe(childGroup);
    expect(childElement.getAttribute('role')).toBe('treeitem');
    expect(childElement.getAttribute('aria-roledescription')).toBe('image');
    expect(childElement.getAttribute('aria-selected')).toBe('false');
    expect(scene.querySelectorAll('[role="treeitem"]')).toHaveLength(2);
  });

  it('uses aria-selected as the sole selection state without changing the accessible name', () => {
    const host = document.createElement('div');
    const mirror = new SpatialMirrorDom(host);

    mirror.upsert({ ...rectangle, selected: true });

    const node = element(host, '[data-node-id="rect-1"]');
    expect(node.getAttribute('role')).toBe('treeitem');
    expect(node.getAttribute('aria-selected')).toBe('true');
    expect(node.hasAttribute('aria-description')).toBe(false);
    expect(node.getAttribute('aria-label')).toBe('Movable rectangle');
  });

  it('creates exactly one pointer-transparent spatial element for one exposed node', () => {
    const host = document.createElement('div');
    const mirror = new SpatialMirrorDom(host);

    mirror.upsert(rectangle);

    const root = element(host, '[data-canvas-accessibility-root]');
    const scene = element(root, '[data-canvas-accessibility-scene]');
    const contextual = element(root, '[data-canvas-accessibility-contextual]');
    const node = element(scene, '[data-node-id="rect-1"]');
    expect(host.childElementCount).toBe(1);
    // root + scene + screen-space contextual layer + the one node.
    expect(host.querySelectorAll('*')).toHaveLength(4);
    expect(contextual.parentElement).toBe(root);
    expect(contextual.childElementCount).toBe(0);
    expect(contextual.style.pointerEvents).toBe('none');
    expect(root.getAttribute('role')).toBe('main');
    expect(root.getAttribute('aria-label')).toBe('Canvas');
    expect(root.tabIndex).toBe(0);
    expect(root.style.position).toBe('absolute');
    expect(root.style.inset).toBe('0px');
    expect(root.style.opacity).toBe('0');
    expect(root.style.pointerEvents).toBe('none');
    expect(root.style.overflow).toBe('visible');
    expect(node.getAttribute('role')).toBe('treeitem');
    expect(node.getAttribute('aria-roledescription')).toBe('image');
    expect(node.getAttribute('aria-label')).toBe('Movable rectangle');
    expect(node.hasAttribute('aria-disabled')).toBe(false);
    expect(node.getAttribute('aria-selected')).toBe('false');
    expect(node.style.position).toBe('absolute');
    expect(node.style.left).toBe('0px');
    expect(node.style.top).toBe('0px');
    expect(node.style.width).toBe('100px');
    expect(node.style.height).toBe('80px');
    expect(node.style.transformOrigin).toBe('0 0');
    // The FORM only. One `matrix()` and nothing else is the claim this snapshot
    // makes; what its six numbers must be is a geometry question, answered
    // against `transformAffine` by the corpus block below and pinned as literal
    // text by the exactly-representable case after it.
    expect(node.style.transform).toMatch(/^matrix\(/);
    expect(node.style.pointerEvents).toBe('none');
    expect(node.style.overflow).toBe('visible');
    expect(node.style.transition).toBe('');
    expect(node.onclick).toBeNull();
    expect(node.childElementCount).toBe(0);
    expect(node.textContent).toBe('');
    expect(mirror.getElement('rect-1')).toBe(node);
  });

  // The mirror is the geometry an E2E run measures, so "looks plausible" is not
  // a passing grade: its CSS must resolve to the SAME matrix the canvas draws.
  // Ground truth is `transformAffine` itself — never a matrix re-derived here —
  // and the mirror's side is read by evaluating its CSS list under the CSS
  // grammar, so a changed order, a flipped sign or a dropped function all land as
  // a different matrix rather than as prose that still reads correctly.
  describe.each(MIRROR_AFFINE_CASES)('geometry for $name', ({ transform }) => {
    it('resolves to the canonical affine of the same transform', () => {
      const host = document.createElement('div');
      const mirror = new SpatialMirrorDom(host);

      mirror.upsert({ ...rectangle, localTransform: transform });

      const node = element(host, '[data-node-id="rect-1"]');
      expect(node.style.transformOrigin).toBe('0 0');
      expect(node.style.width).toBe(`${transform.width}px`);
      expect(node.style.height).toBe(`${transform.height}px`);
      expectAffineEqual(
        evaluateCssTransform(node.style.transform),
        transformAffine(transform),
        MATRIX_TOLERANCE,
        'mirrored transform',
      );
    });
  });

  /**
   * The literal text, on the one transform whose matrix is exactly
   * representable — so the assertion is six readable numbers rather than
   * seventeen digits of float.
   *
   * A 100x40 box at the origin, turned a quarter clockwise and mirrored. The
   * quarter turn sends the X axis to (0, 1); `transformAffine` applies the
   * reflection to the RIGHT of that, which negates the X COLUMN alone, giving
   * (0, -1) and leaving the Y column (-1, 0). Folding the centre pivot (50, 20)
   * back in puts the local origin at (50 + 20, 20 + 50).
   *
   * Every plausible error moves a printed number: reflecting on the left would
   * negate the Y column instead, turning the other way would swap both signs,
   * and pivoting on the origin would drop the translation to (0, 0).
   */
  it('writes the canonical matrix as its only transform function', () => {
    const host = document.createElement('div');
    const mirror = new SpatialMirrorDom(host);

    mirror.upsert({
      ...rectangle,
      localTransform: { x: 0, y: 0, width: 100, height: 40, rotation: 90, flipHorizontal: true },
    });

    const node = element(host, '[data-node-id="rect-1"]');
    expect(node.style.transform).toBe('matrix(0, -1, -1, 0, 70, 70)');
    expect(node.style.transformOrigin).toBe('0 0');
  });

  it('updates pan and zoom with one scene-layer transform', () => {
    const host = document.createElement('div');
    const mirror = new SpatialMirrorDom(host);

    mirror.setViewport({ x: 40, y: -20, scale: 2 });

    const scene = element(host, '[data-canvas-accessibility-scene]');
    expect(scene.style.transform).toBe('translate(40px, -20px) scale(2)');
    expect(scene.style.transformOrigin).toBe('0 0');
  });

  it('updates an existing node in place without adding wrappers or stale ARIA state', () => {
    const host = document.createElement('div');
    const mirror = new SpatialMirrorDom(host);
    mirror.upsert(rectangle);
    const original = mirror.getElement(rectangle.id);

    mirror.upsert({
      ...rectangle,
      name: 'Renamed rectangle',
      disabled: true,
      clipsChildren: true,
      localTransform: {
        ...rectangle.localTransform,
        x: 320,
        flipHorizontal: true,
      },
    });

    const updated = mirror.getElement(rectangle.id);
    expect(updated).toBe(original);
    expect(updated?.getAttribute('aria-label')).toBe('Renamed rectangle');
    expect(updated?.getAttribute('aria-disabled')).toBe('true');
    expect(updated?.style.overflow).toBe('hidden');
    // The element kept its identity AND took the new geometry. Compared as a
    // matrix rather than as text: 15 degrees has no exact float, so a string
    // here would be seventeen digits nobody can check by eye, and the thing
    // worth asserting is where the box ends up.
    expectAffineEqual(
      evaluateCssTransform(updated!.style.transform),
      transformAffine({ ...rectangle.localTransform, x: 320, flipHorizontal: true }),
      MATRIX_TOLERANCE,
      'updated transform',
    );
    expect(host.querySelectorAll('[data-node-id]')).toHaveLength(1);

    mirror.upsert(rectangle);
    expect(updated?.hasAttribute('aria-disabled')).toBe(false);
  });

  it('nests under the current parent and reparents the same element on update', () => {
    const host = document.createElement('div');
    const mirror = new SpatialMirrorDom(host);
    const parent = {
      ...rectangle,
      id: 'parent',
      name: 'Parent',
      role: 'group',
    } as const;
    const nextParent = {
      ...parent,
      id: 'next-parent',
      name: 'Next parent',
    } as const;
    const child = {
      ...rectangle,
      id: 'child',
      parentId: parent.id,
      name: 'Child',
    } as const;
    mirror.upsert(parent);
    mirror.upsert(nextParent);

    mirror.upsert(child);

    const parentElement = mirror.getElement(parent.id);
    const childElement = mirror.getElement(child.id);
    expect(childElement?.parentElement?.parentElement).toBe(parentElement);

    mirror.upsert({ ...child, parentId: nextParent.id });
    expect(mirror.getElement(child.id)).toBe(childElement);
    expect(childElement?.parentElement?.parentElement).toBe(mirror.getElement(nextParent.id));
    expect(host.querySelectorAll('[data-node-id]')).toHaveLength(3);
  });

  it('places an existing handle before a visible sibling without storing order state', () => {
    const host = document.createElement('div');
    const mirror = new SpatialMirrorDom(host);
    const parent = {
      ...rectangle,
      id: 'parent',
      name: 'Parent',
      role: 'group',
    } as const;
    const first = { ...rectangle, id: 'first', parentId: parent.id } as const;
    const middle = { ...rectangle, id: 'middle', parentId: parent.id } as const;
    const last = { ...rectangle, id: 'last', parentId: parent.id } as const;
    mirror.upsert(parent);
    mirror.upsert(first);
    mirror.upsert(last);
    mirror.upsert(middle);
    const handles = [first.id, middle.id, last.id].map((id) => mirror.getElement(id));
    mirror.placeAfter(middle.id, first.id);

    const childGroup = mirror.getElement(parent.id)!.querySelector<HTMLElement>(':scope > [role="group"]')!;
    expect([...childGroup.children].map((child) => (child as HTMLElement).dataset.nodeId)).toEqual([
      'first',
      'middle',
      'last',
    ]);
    expect([first.id, middle.id, last.id].map((id) => mirror.getElement(id))).toEqual(handles);
  });

  it('forgets order on detach, including the surviving parent, while sibling groups stay ordered', () => {
    const mirror = new SpatialMirrorDom(document.createElement('div'));
    const roots = ['frame', 'other'];
    const children = ['child'];
    const siblings = ['sibling'];
    for (const id of roots) mirror.upsert({ ...rectangle, id, parentId: null });
    mirror.upsert({ ...rectangle, id: 'child', parentId: 'frame' });
    mirror.upsert({ ...rectangle, id: 'sibling', parentId: 'other' });
    mirror.orderChildren(null, roots);
    mirror.orderChildren('frame', children);
    mirror.orderChildren('other', siblings);
    const place = vi.spyOn(mirror, 'placeAfter');
    mirror.orderChildren('frame', children);
    mirror.orderChildren(null, roots);
    expect(place).not.toHaveBeenCalled();

    mirror.remove('frame');

    mirror.orderChildren('other', siblings);
    expect(place).not.toHaveBeenCalled();
    mirror.orderChildren(null, roots);
    expect(place.mock.calls).toEqual([['other', null]]);
    mirror.upsert({ ...rectangle, id: 'frame', parentId: null });
    mirror.upsert({ ...rectangle, id: 'child', parentId: 'frame' });
    mirror.orderChildren('frame', children);
    expect(place).toHaveBeenLastCalledWith('child', null);
    mirror.orderChildren(null, roots);
    expect(mirror.getElement('frame')?.nextElementSibling).toBe(mirror.getElement('other'));
  });

  it('omits hidden nodes and removes an existing hidden branch from the handle map', () => {
    const host = document.createElement('div');
    const mirror = new SpatialMirrorDom(host);
    mirror.upsert({ ...rectangle, id: 'hidden', hidden: true });
    expect(host.querySelector('[data-node-id="hidden"]')).toBeNull();
    expect(mirror.getElement('hidden')).toBeUndefined();

    const parent = { ...rectangle, id: 'parent', role: 'group' } as const;
    const child = { ...rectangle, id: 'child', parentId: parent.id } as const;
    mirror.upsert(parent);
    mirror.upsert(child);

    mirror.upsert({ ...parent, hidden: true });

    expect(host.querySelector('[data-node-id="parent"]')).toBeNull();
    expect(host.querySelector('[data-node-id="child"]')).toBeNull();
    expect(mirror.getElement(parent.id)).toBeUndefined();
    expect(mirror.getElement(child.id)).toBeUndefined();
  });

  it('removes descendant handles without relying on diagnostic node attributes', () => {
    const host = document.createElement('div');
    const mirror = new SpatialMirrorDom(host);
    const parent = { ...rectangle, id: 'parent', role: 'group' } as const;
    const child = { ...rectangle, id: 'child', parentId: parent.id } as const;
    const grandchild = {
      ...rectangle,
      id: 'grandchild',
      parentId: child.id,
    } as const;
    const sibling = { ...rectangle, id: 'sibling' } as const;
    mirror.upsert(parent);
    mirror.upsert(child);
    mirror.upsert(grandchild);
    mirror.upsert(sibling);
    mirror.getElement(parent.id)?.setAttribute('data-node-id', 'diagnostic-only');

    mirror.remove(parent.id);

    expect(mirror.getElement(parent.id)).toBeUndefined();
    expect(mirror.getElement(child.id)).toBeUndefined();
    expect(mirror.getElement(grandchild.id)).toBeUndefined();
    expect(mirror.getElement(sibling.id)).toBeDefined();
    expect(host.querySelectorAll('[data-node-id]')).toHaveLength(1);
  });

  it('reflects a selected node to aria-selected without mutating its accessible name', () => {
    const host = document.createElement('div');
    const mirror = new SpatialMirrorDom(host);

    mirror.upsert({ ...rectangle, selected: true });

    const node = element(host, '[data-node-id="rect-1"]');
    expect(node.getAttribute('aria-selected')).toBe('true');
    expect(node.hasAttribute('aria-description')).toBe(false);
    expect(node.getAttribute('aria-label')).toBe('Movable rectangle');
  });

  it('reflects an editing node to aria-description', () => {
    const host = document.createElement('div');
    const mirror = new SpatialMirrorDom(host);

    mirror.upsert({ ...rectangle, editing: true });

    const node = element(host, '[data-node-id="rect-1"]');
    expect(node.getAttribute('aria-description')).toBe('Editing');
  });

  it('keeps selection and editing on their distinct standard ARIA states', () => {
    const host = document.createElement('div');
    const mirror = new SpatialMirrorDom(host);

    mirror.upsert({ ...rectangle, selected: true, editing: true });

    const node = element(host, '[data-node-id="rect-1"]');
    expect(node.getAttribute('aria-selected')).toBe('true');
    expect(node.getAttribute('aria-description')).toBe('Editing');
  });

  it('omits aria-description when a node is neither selected nor editing', () => {
    const host = document.createElement('div');
    const mirror = new SpatialMirrorDom(host);

    mirror.upsert(rectangle);

    const node = element(host, '[data-node-id="rect-1"]');
    expect(node.hasAttribute('aria-description')).toBe(false);
  });

  it('updates aria-selected when selection toggles back off', () => {
    const host = document.createElement('div');
    const mirror = new SpatialMirrorDom(host);
    mirror.upsert({ ...rectangle, selected: true });
    const node = element(host, '[data-node-id="rect-1"]');
    expect(node.getAttribute('aria-selected')).toBe('true');
    expect(node.hasAttribute('aria-description')).toBe(false);

    mirror.upsert({ ...rectangle, selected: false });

    expect(node.getAttribute('aria-selected')).toBe('false');
    expect(node.hasAttribute('aria-description')).toBe(false);
  });

  it('keeps a locked node on aria-disabled and out of aria-description', () => {
    const host = document.createElement('div');
    const mirror = new SpatialMirrorDom(host);

    mirror.upsert({ ...rectangle, disabled: true });

    const node = element(host, '[data-node-id="rect-1"]');
    expect(node.getAttribute('aria-disabled')).toBe('true');
    expect(node.hasAttribute('aria-description')).toBe(false);
  });

  it('clear retains the owner structure while destroy removes it and all handles', () => {
    const host = document.createElement('div');
    const mirror = new SpatialMirrorDom(host);
    mirror.upsert(rectangle);

    mirror.clear();
    mirror.clear();

    expect(host.childElementCount).toBe(1);
    expect(host.querySelector('[data-canvas-accessibility-root]')).not.toBeNull();
    expect(element(host, '[data-canvas-accessibility-scene]').childElementCount).toBe(0);
    expect(mirror.getElement(rectangle.id)).toBeUndefined();

    mirror.upsert(rectangle);
    mirror.destroy();
    mirror.destroy();
    mirror.upsert(rectangle);

    expect(host.childElementCount).toBe(0);
    expect(mirror.getElement(rectangle.id)).toBeUndefined();
  });
});
