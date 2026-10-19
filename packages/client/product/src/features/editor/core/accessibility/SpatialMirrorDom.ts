import type { AccessibleSceneNode } from '@repo/engine/accessibility';
import type { AccessibleContextualControl } from '@repo/renderer/accessibility';
import { transformAffine, type ViewportState } from '@repo/engine/geometry';

/**
 * Mirror one node's box as CSS. The matrix this resolves to must EQUAL
 * `transformAffine(node.localTransform)` — the mirror is the geometry an E2E run
 * measures, so one that merely looks right reports a falsehood the suite then
 * certifies as true.
 *
 * So it IS that matrix, written out. `transform-origin: 0 0` removes the only
 * remaining conversion: `transformAffine` has already folded the centre-pivot
 * translate pair into `tx`/`ty`, so with no origin of its own the CSS matrix is
 * the local matrix, cell for cell.
 *
 * This used to be a list of named operations, and the list could not be written
 * naively. CSS `skewX(a)` sends the Y axis to `(tan a, 1)`, while this model's
 * is the UNIT `(sin k, cos k)` — the same direction, `sec k` too long — so the
 * faithful form needed a compensating `scaleY(cos k)` and its own `Math.cos`,
 * plus an argument about why `scaleX` had to come last (the reflection sits to
 * the RIGHT of the rotate-skew matrix, negating the X column alone). Every one
 * of those was a second statement of something `transformAffine` already says,
 * and a second statement is a thing that can drift.
 *
 * CSS Transforms Level 1 settles it rather than merely permitting it: a computed
 * transform list serializes to exactly one `matrix()`. Named operations are an
 * authoring notation; what is written here is a resolved transform.
 */
function applyNodeStyle(element: HTMLElement, node: AccessibleSceneNode): void {
  const { width, height } = node.localTransform;
  const m = transformAffine(node.localTransform);
  element.style.position = 'absolute';
  element.style.left = '0';
  element.style.top = '0';
  element.style.width = `${width}px`;
  element.style.height = `${height}px`;
  element.style.transformOrigin = '0 0';
  element.style.transform = `matrix(${m.a}, ${m.b}, ${m.c}, ${m.d}, ${m.tx}, ${m.ty})`;
  element.style.pointerEvents = 'none';
  element.style.overflow = node.clipsChildren ? 'hidden' : 'visible';
}

export class SpatialMirrorDom {
  private readonly root: HTMLElement;
  private readonly scene: HTMLElement;
  private readonly contextual: HTMLElement;
  private readonly elements = new Map<string, HTMLElement>();
  private readonly elementIds = new WeakMap<HTMLElement, string>();
  private readonly childGroups = new Map<string, HTMLElement>();
  private readonly childGroupOwners = new WeakMap<HTMLElement, string>();
  private readonly contextualElements = new Map<string, HTMLElement>();
  private destroyed = false;

  constructor(host: HTMLElement) {
    const document = host.ownerDocument;
    const root = document.createElement('div');
    root.dataset.canvasAccessibilityRoot = '';
    root.setAttribute('role', 'main');
    root.setAttribute('aria-label', 'Canvas');
    root.tabIndex = 0;
    Object.assign(root.style, {
      position: 'absolute',
      inset: '0',
      opacity: '0',
      pointerEvents: 'none',
      overflow: 'visible',
    });

    const scene = document.createElement('div');
    scene.dataset.canvasAccessibilityScene = '';
    scene.setAttribute('role', 'tree');
    scene.setAttribute('aria-label', 'Canvas scene');
    scene.setAttribute('aria-multiselectable', 'true');
    Object.assign(scene.style, {
      position: 'absolute',
      inset: '0',
      transformOrigin: '0 0',
      pointerEvents: 'none',
    });

    // Screen-space chrome layer — a sibling of `scene`, NOT under the scene
    // transform. Contextual controls (selection handles, connector endpoints) are
    // fixed-size CSS-px boxes already projected through the viewport, so they must
    // NOT ride the scene's pan/zoom transform.
    const contextual = document.createElement('div');
    contextual.dataset.canvasAccessibilityContextual = '';
    Object.assign(contextual.style, {
      position: 'absolute',
      inset: '0',
      pointerEvents: 'none',
    });

    root.append(scene, contextual);
    host.append(root);
    this.root = root;
    this.scene = scene;
    this.contextual = contextual;
  }

  setViewport(viewport: ViewportState): void {
    if (this.destroyed) return;
    this.scene.style.transform = `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.scale})`;
  }

  /**
   * Toggle `aria-busy` on the canvas AX root. The controller keeps it raised
   * until initial materialization and queued incremental publication settle —
   * the readiness signal a scene query observes before reading the mirror.
   */
  setBusy(busy: boolean): void {
    if (this.destroyed) return;
    if (busy) this.root.setAttribute('aria-busy', 'true');
    else this.root.removeAttribute('aria-busy');
  }

  upsert(node: AccessibleSceneNode): void {
    if (this.destroyed) return;
    if (node.hidden) {
      this.remove(node.id);
      return;
    }

    let element = this.elements.get(node.id);
    if (!element) {
      element = this.root.ownerDocument.createElement('div');
      element.dataset.nodeId = node.id;
      this.elements.set(node.id, element);
      this.elementIds.set(element, node.id);
    }

    element.setAttribute('role', 'treeitem');
    element.setAttribute('aria-roledescription', node.role === 'img' ? 'image' : 'group');
    element.setAttribute('aria-label', node.name);
    element.setAttribute('aria-selected', node.selected ? 'true' : 'false');
    if (node.disabled) element.setAttribute('aria-disabled', 'true');
    else element.removeAttribute('aria-disabled');

    if (node.editing) element.setAttribute('aria-description', 'Editing');
    else element.removeAttribute('aria-description');

    applyNodeStyle(element, node);

    const container = node.parentId === null ? this.scene : this.ensureChildGroup(node.parentId);
    if (element.parentElement !== container) {
      const previousContainer = element.parentElement;
      container.append(element);
      this.pruneEmptyChildGroup(previousContainer);
    }
  }

  private ensureChildGroup(parentId: string): HTMLElement {
    const existing = this.childGroups.get(parentId);
    if (existing) return existing;

    const parent = this.elements.get(parentId);
    if (!parent) throw new Error(`Accessible parent ${JSON.stringify(parentId)} must be upserted first`);
    const group = this.root.ownerDocument.createElement('div');
    group.setAttribute('role', 'group');
    this.childGroups.set(parentId, group);
    this.childGroupOwners.set(group, parentId);
    parent.setAttribute('aria-expanded', 'true');
    parent.append(group);
    return group;
  }

  private pruneEmptyChildGroup(candidate: Element | null): void {
    if (!(candidate instanceof HTMLElement) || candidate.childElementCount > 0) return;
    const ownerId = this.childGroupOwners.get(candidate);
    if (ownerId === undefined) return;
    candidate.remove();
    this.childGroups.delete(ownerId);
    this.elements.get(ownerId)?.removeAttribute('aria-expanded');
  }

  remove(id: string): void {
    const element = this.elements.get(id);
    if (!element) return;

    const parentGroup = element.parentElement;

    const branch = [element, ...element.querySelectorAll<HTMLElement>('*')];
    for (const descendant of branch) {
      const descendantId = this.elementIds.get(descendant);
      if (descendantId !== undefined) {
        this.elements.delete(descendantId);
        this.childGroups.delete(descendantId);
      }
    }
    element.remove();
    this.pruneEmptyChildGroup(parentGroup);
  }

  placeBefore(id: string, siblingId: string | null): void {
    if (this.destroyed) return;
    const element = this.elements.get(id);
    const parent = element?.parentElement;
    if (!element || !parent) return;

    if (siblingId === null) {
      if (element.nextElementSibling) parent.append(element);
      return;
    }

    const sibling = this.elements.get(siblingId);
    if (!sibling || sibling === element || sibling.parentElement !== parent) return;
    if (element.nextElementSibling !== sibling) parent.insertBefore(element, sibling);
  }

  /**
   * Reconcile the screen-space contextual control layer to exactly `controls`:
   * upsert one `role`+`aria-label` box per control keyed by `control.key`,
   * positioned by its screen-space bounds (CSS px), and remove any control no
   * longer present. Kept separate from the scene-node element map.
   */
  setContextualControls(controls: readonly AccessibleContextualControl[]): void {
    if (this.destroyed) return;

    const seen = new Set<string>();
    for (const control of controls) {
      seen.add(control.key);
      let element = this.contextualElements.get(control.key);
      if (!element) {
        element = this.contextual.ownerDocument.createElement('div');
        this.contextualElements.set(control.key, element);
        this.contextual.append(element);
      }

      element.setAttribute('role', control.role);
      element.setAttribute('aria-label', control.name);

      const { x, y, width, height } = control.screenBounds;
      Object.assign(element.style, {
        position: 'absolute',
        left: `${x}px`,
        top: `${y}px`,
        width: `${width}px`,
        height: `${height}px`,
        pointerEvents: 'none',
      });
    }

    for (const [key, element] of this.contextualElements) {
      if (seen.has(key)) continue;
      element.remove();
      this.contextualElements.delete(key);
    }
  }

  clear(): void {
    this.scene.replaceChildren();
    this.elements.clear();
    this.childGroups.clear();
    this.contextual.replaceChildren();
    this.contextualElements.clear();
  }

  getElement(id: string): HTMLElement | undefined {
    return this.elements.get(id);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.clear();
    this.root.remove();
    this.destroyed = true;
  }
}
