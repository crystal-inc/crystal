import type { AccessibleSceneNode } from '@repo/engine/accessibility';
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
  private readonly elements = new Map<string, HTMLElement>();
  private readonly elementIds = new WeakMap<HTMLElement, string>();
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

    root.append(scene);
    host.append(root);
    this.root = root;
    this.scene = scene;
  }

  setViewport(viewport: ViewportState): void {
    if (this.destroyed) return;
    this.scene.style.transform =
      `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.scale})`;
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

  clear(): void {
    this.scene.replaceChildren();
    this.elements.clear();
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
