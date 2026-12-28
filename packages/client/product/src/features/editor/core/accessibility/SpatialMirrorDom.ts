import type { AccessibleSceneNode } from '@repo/engine/accessibility';
import type { AccessibleContextualControl } from '@repo/renderer/accessibility';
import { transformAffine, type ViewportState } from '@repo/engine/geometry';

/**
 * Mirror one node's box as CSS. The matrix this resolves to must EQUAL
 * `transformAffine(node.localTransform)`: the mirror is the geometry an E2E run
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
 * is the UNIT `(sin k, cos k)` (the same direction, `sec k` too long) so the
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
function nodePresentation(node: AccessibleSceneNode): Presentation {
  const m = transformAffine(node.localTransform);
  return {
    role: node.role === 'img' ? 'image' : 'group',
    name: node.name,
    selected: node.selected ? 'true' : 'false',
    disabled: node.disabled ? 'true' : null,
    description: node.editing ? 'Editing' : null,
    width: `${node.localTransform.width}px`,
    height: `${node.localTransform.height}px`,
    transform: `matrix(${m.a}, ${m.b}, ${m.c}, ${m.d}, ${m.tx}, ${m.ty})`,
    overflow: node.clipsChildren ? 'hidden' : 'visible',
  };
}

/** What one element currently shows; an upsert writes only the fields that differ. */
interface Presentation {
  readonly role: string;
  readonly name: string;
  readonly selected: string;
  readonly disabled: string | null;
  readonly description: string | null;
  readonly width: string;
  readonly height: string;
  readonly transform: string;
  readonly overflow: string;
}
const ATTRIBUTES = {
  role: 'aria-roledescription',
  name: 'aria-label',
  selected: 'aria-selected',
  disabled: 'aria-disabled',
  description: 'aria-description',
} as const;
const STYLES = ['width', 'height', 'transform', 'overflow'] as const;

function applyPresentation(
  element: HTMLElement,
  next: Presentation,
  previous: Presentation | undefined,
): void {
  for (const key of Object.keys(ATTRIBUTES) as (keyof typeof ATTRIBUTES)[]) {
    const value = next[key];
    if (previous && previous[key] === value) continue;
    if (value === null) element.removeAttribute(ATTRIBUTES[key]);
    else element.setAttribute(ATTRIBUTES[key], value);
  }
  for (const key of STYLES)
    if (!previous || previous[key] !== next[key])
      element.style[key] = next[key];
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
  private readonly presented = new WeakMap<HTMLElement, Presentation>();
  // Each live container remembers its last graph order by identity. Removed
  // groups and superseded graph lists can be collected independently.
  private readonly childOrders = new WeakMap<
    HTMLElement,
    WeakRef<readonly string[]>
  >();
  private busy = false;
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

    // Screen-space chrome layer: a sibling of `scene`, NOT under the scene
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
   * until initial materialization and queued incremental publication settle:
   * the readiness signal a scene query observes before reading the mirror.
   */
  setBusy(busy: boolean): void {
    if (this.destroyed || busy === this.busy) return;
    this.busy = busy;
    if (busy) this.root.setAttribute('aria-busy', 'true');
    else this.root.removeAttribute('aria-busy');
  }

  /**
   * Show a node, writing only what changed since its last upsert. Its parent must be shown, and
   * outside the node's own branch (see `holds`).
   */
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
      element.setAttribute('role', 'treeitem');
      Object.assign(element.style, {
        position: 'absolute',
        left: '0',
        top: '0',
        transformOrigin: '0 0',
        pointerEvents: 'none',
      });
      this.elements.set(node.id, element);
      this.elementIds.set(element, node.id);
    }

    const next = nodePresentation(node);
    applyPresentation(element, next, this.presented.get(element));
    this.presented.set(element, next);
    this.attach(element, node.parentId);
  }

  /** Move a shown node under `parentId` (null: the scene), leaving what it shows as it is. */
  reparent(id: string, parentId: string | null): void {
    const element = this.elements.get(id);
    if (this.destroyed || !element) return;
    this.attach(element, parentId);
  }

  /** True while `id` is shown somewhere inside `ancestorId`, or is `ancestorId` itself. */
  holds(ancestorId: string, id: string): boolean {
    const element = this.elements.get(id);
    return (
      element !== undefined &&
      this.elements.get(ancestorId)?.contains(element) === true
    );
  }

  private attach(element: HTMLElement, parentId: string | null): void {
    const container =
      parentId === null ? this.scene : this.ensureChildGroup(parentId);
    if (element.parentElement === container) return;
    const previousContainer = element.parentElement;
    this.childOrders.delete(container);
    container.append(element);
    this.childDetached(previousContainer);
  }

  private ensureChildGroup(parentId: string): HTMLElement {
    const existing = this.childGroups.get(parentId);
    if (existing) return existing;

    const parent = this.elements.get(parentId);
    if (!parent)
      throw new Error(
        `Accessible parent ${JSON.stringify(parentId)} must be upserted first`,
      );
    const group = this.root.ownerDocument.createElement('div');
    group.setAttribute('role', 'group');
    this.childGroups.set(parentId, group);
    this.childGroupOwners.set(group, parentId);
    parent.setAttribute('aria-expanded', 'true');
    parent.append(group);
    return group;
  }

  private childDetached(candidate: HTMLElement | null): void {
    if (!candidate) return;
    this.childOrders.delete(candidate);
    if (candidate.childElementCount > 0) return;
    const ownerId = this.childGroupOwners.get(candidate);
    if (ownerId === undefined) return;
    candidate.remove();
    this.childGroups.delete(ownerId);
    this.elements.get(ownerId)?.removeAttribute('aria-expanded');
  }

  /** Remove `id` with its whole branch; returns every node id that left the mirror. */
  remove(id: string): string[] {
    const element = this.elements.get(id);
    if (!element) return [];

    const parentGroup = element.parentElement;
    const removed: string[] = [];
    const branch = [element, ...element.querySelectorAll<HTMLElement>('*')];
    for (const descendant of branch) {
      const descendantId = this.elementIds.get(descendant);
      if (
        descendantId !== undefined &&
        this.elements.get(descendantId) === descendant
      ) {
        removed.push(descendantId);
        this.elements.delete(descendantId);
        this.childGroups.delete(descendantId);
      }
    }
    element.remove();
    this.childDetached(parentGroup);
    return removed;
  }

  /** Place `id` directly after its sibling `previousId`, or first when null. */
  placeAfter(id: string, previousId: string | null): void {
    if (this.destroyed) return;
    const element = this.elements.get(id);
    const container = element?.parentElement;
    if (!element || !container) return;
    const previous = previousId === null ? null : this.elements.get(previousId);
    if (previous === undefined || previous === element) return;
    if (previous && previous.parentElement !== container) return;
    const next = previous
      ? previous.nextElementSibling
      : container.firstElementChild;
    if (next !== element) {
      this.childOrders.delete(container);
      container.insertBefore(element, next);
    }
  }

  orderChildren(parentId: string | null, ids: readonly string[]): void {
    const container =
      parentId === null ? this.scene : this.childGroups.get(parentId);
    if (
      this.destroyed ||
      !container ||
      this.childOrders.get(container)?.deref() === ids
    )
      return;
    let previous: string | null = null;
    for (const id of ids) {
      if (!this.elements.has(id)) continue;
      this.placeAfter(id, previous);
      previous = id;
    }
    this.childOrders.set(container, new WeakRef(ids));
  }

  /**
   * Reconcile the screen-space contextual control layer to exactly `controls`:
   * upsert one `role`+`aria-label` box per control keyed by `control.key`,
   * positioned by its screen-space bounds (CSS px), and remove any control no
   * longer present. Kept separate from the scene-node element map.
   */
  setContextualControls(
    controls: readonly AccessibleContextualControl[],
  ): void {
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
    this.childOrders.delete(this.scene);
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
