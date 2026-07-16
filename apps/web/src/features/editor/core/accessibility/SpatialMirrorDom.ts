import type { AccessibleSceneNode } from '@repo/engine/accessibility';
import type { AccessibleContextualControl } from '@repo/renderer/accessibility';
import type { ViewportState } from '@repo/engine/geometry';

function applyNodeStyle(element: HTMLElement, node: AccessibleSceneNode): void {
  const { x, y, width, height, rotation, flipHorizontal } = node.localTransform;
  element.style.position = 'absolute';
  element.style.left = '0';
  element.style.top = '0';
  element.style.width = `${width}px`;
  element.style.height = `${height}px`;
  element.style.transformOrigin = 'center center';
  element.style.transform =
    `translate(${x}px, ${y}px) rotate(${rotation}deg) scaleX(${flipHorizontal ? -1 : 1})`;
  element.style.pointerEvents = 'none';
  element.style.overflow = node.clipsChildren ? 'hidden' : 'visible';
}

export class SpatialMirrorDom {
  private readonly root: HTMLElement;
  private readonly scene: HTMLElement;
  private readonly contextual: HTMLElement;
  private readonly elements = new Map<string, HTMLElement>();
  private readonly elementIds = new WeakMap<HTMLElement, string>();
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
    this.scene.style.transform =
      `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.scale})`;
  }

  /**
   * Toggle `aria-busy` on the canvas AX root. The controller raises it while a
   * chunked build is materializing the tree and clears it on completion — the
   * readiness signal an E2E run waits on before a name query.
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

    element.setAttribute('role', node.role);
    element.setAttribute('aria-label', node.name);
    if (node.disabled) element.setAttribute('aria-disabled', 'true');
    else element.removeAttribute('aria-disabled');

    const softStates: string[] = [];
    if (node.selected) softStates.push('Selected');
    if (node.editing) softStates.push('Editing');
    if (softStates.length > 0) element.setAttribute('aria-description', softStates.join(', '));
    else element.removeAttribute('aria-description');

    applyNodeStyle(element, node);

    const parent = node.parentId ? this.elements.get(node.parentId) : undefined;
    const container = parent ?? this.scene;
    if (element.parentElement !== container) container.append(element);
  }

  remove(id: string): void {
    const element = this.elements.get(id);
    if (!element) return;

    const branch = [element, ...element.querySelectorAll<HTMLElement>('*')];
    for (const descendant of branch) {
      const descendantId = this.elementIds.get(descendant);
      if (descendantId !== undefined) this.elements.delete(descendantId);
    }
    element.remove();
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
