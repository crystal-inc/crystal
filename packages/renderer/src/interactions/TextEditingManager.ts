import type { EngineContext } from '../core/EnginePlugin';
import type { CanvasStateProvider } from '../types';
import { TextMeasurer } from '../shapes/TextMeasurer';
import type { MeasuredText, TextMeasureStyle } from '../shapes/TextMeasurer';
import { getWorldTransform } from '@repo/engine/geometry';
import { CURSOR_BLINK_INTERVAL } from '../config';

export class TextEditingManager {
  private context: EngineContext;
  private textarea: HTMLTextAreaElement;
  private measurer = new TextMeasurer();
  private blinkTimer: ReturnType<typeof setInterval> | null = null;
  private cachedMetrics: MeasuredText | null = null;
  private isComposing = false;
  private trackedAutoResize = new Map<string, string>();
  private unsubscribe?: () => void;

  constructor(context: EngineContext) {
    this.context = context;
    this.textarea = this.createTextarea();
    this.context.canvas.parentElement!.appendChild(this.textarea);
    // Defer subscription to avoid running during other store updates
    this.unsubscribe = context.state.subscribe(() => {
      queueMicrotask(() => this.checkAutoResizeChanges());
    });
  }

  private checkAutoResizeChanges(): void {
    const { nodes } = this.context.state.getScene();
    const toResize: string[] = [];
    for (const [id, node] of nodes) {
      if (node.type !== 'text' || !node.components.text) continue;
      const current = node.components.text.autoResize;
      const prev = this.trackedAutoResize.get(id);
      if (prev !== undefined && prev !== current) {
        toResize.push(id);
      }
      this.trackedAutoResize.set(id, current);
    }
    for (const id of this.trackedAutoResize.keys()) {
      if (!nodes.has(id)) this.trackedAutoResize.delete(id);
    }
    for (const id of toResize) {
      this.cachedMetrics = null;
      this.resizeNodeToFit(id);
    }
  }

  private createTextarea(): HTMLTextAreaElement {
    const el = document.createElement('textarea');
    el.style.position = 'fixed';
    el.style.top = '-9999px';
    el.style.left = '-9999px';
    el.style.opacity = '0';
    el.style.width = '1px';
    el.style.height = '1px';
    el.style.padding = '0';
    el.style.border = 'none';
    el.style.outline = 'none';
    el.style.resize = 'none';
    el.style.overflow = 'hidden';
    el.setAttribute('autocomplete', 'off');
    el.setAttribute('autocorrect', 'off');
    el.setAttribute('autocapitalize', 'off');
    el.setAttribute('spellcheck', 'false');

    el.addEventListener('input', this.onInput);
    el.addEventListener('keydown', this.onKeyDown);
    el.addEventListener('compositionstart', this.onCompositionStart);
    el.addEventListener('compositionend', this.onCompositionEnd);

    return el;
  }

  get state(): CanvasStateProvider {
    return this.context.state;
  }

  get isEditing(): boolean {
    return this.state.getEditingState().nodeId !== null;
  }

  get editingNodeId(): string | null {
    return this.state.getEditingState().nodeId;
  }

  enterEditing(nodeId: string): void {
    const node = this.state.getGraph().getNode(nodeId);
    if (!node || node.type !== 'text') return;

    this.state.enterEditing(nodeId);
    this.state.select([nodeId]);

    const content = node.components.text!.content;
    this.textarea.value = content;

    // Place cursor at end
    const endPos = content.length;
    this.state.updateEditingCursor(endPos, null, null);

    // Defer focus — browser restores focus to the clicked element after pointer event handlers
    requestAnimationFrame(() => {
      this.textarea.focus();
      this.textarea.selectionStart = endPos;
      this.textarea.selectionEnd = endPos;
    });

    this.cachedMetrics = null;
    this.resizeNodeToFit(nodeId);
    this.startBlink();
  }

  exitEditing(): void {
    const { nodeId } = this.state.getEditingState();
    if (!nodeId) return;

    this.stopBlink();

    // Check if content is empty — delete node if so
    const node = this.state.getGraph().getNode(nodeId);
    const content = node?.components.text?.content ?? '';

    this.state.exitEditing();
    this.textarea.blur();
    this.textarea.value = '';
    this.cachedMetrics = null;

    if (content.trim() === '') {
      this.state.removeNode(nodeId);
      this.state.clearSelection();
    }

    this.state.setActiveTool('move');
  }

  getMetrics(): MeasuredText | null {
    const { nodeId } = this.state.getEditingState();
    if (!nodeId) return null;

    if (this.cachedMetrics) return this.cachedMetrics;

    const node = this.state.getGraph().getNode(nodeId);
    if (!node?.components.text) return null;

    const text = node.components.text;
    const lineHeight = text.lineHeight === 'auto'
      ? text.fontSize * 1.2
      : text.lineHeight * text.fontSize;

    const style: TextMeasureStyle = {
      fontFamily: text.fontFamily,
      fontSize: text.fontSize,
      fontWeight: text.fontWeight,
      lineHeight,
    };

    const wrapWidth = text.autoResize === 'width' ? null : node.components.transform.width;
    this.cachedMetrics = this.measurer.measure(text.content, style, wrapWidth);
    return this.cachedMetrics;
  }

  handlePointerDown(worldX: number, worldY: number): void {
    const { nodeId } = this.state.getEditingState();
    if (!nodeId) return;

    const metrics = this.getMetrics();
    if (!metrics) return;

    const localPoint = this.worldToLocal(nodeId, worldX, worldY);
    const cursorPos = this.measurer.hitTestPoint(metrics, localPoint.x, localPoint.y);

    this.state.updateEditingCursor(cursorPos, null, null);
    this.syncTextareaSelection();
    this.resetBlink();
    requestAnimationFrame(() => this.textarea.focus());
  }

  handlePointerDrag(worldX: number, worldY: number): void {
    const { nodeId, cursorPos } = this.state.getEditingState();
    if (!nodeId) return;

    const metrics = this.getMetrics();
    if (!metrics) return;

    const localPoint = this.worldToLocal(nodeId, worldX, worldY);
    const dragPos = this.measurer.hitTestPoint(metrics, localPoint.x, localPoint.y);

    const selStart = Math.min(cursorPos, dragPos);
    const selEnd = Math.max(cursorPos, dragPos);

    if (selStart === selEnd) {
      this.state.updateEditingCursor(dragPos, null, null);
    } else {
      this.state.updateEditingCursor(dragPos, selStart, selEnd);
    }
    this.syncTextareaSelection();
  }

  handleDoubleClickWord(worldX: number, worldY: number): void {
    const { nodeId } = this.state.getEditingState();
    if (!nodeId) return;

    const node = this.state.getGraph().getNode(nodeId);
    if (!node?.components.text) return;

    const metrics = this.getMetrics();
    if (!metrics) return;

    const localPoint = this.worldToLocal(nodeId, worldX, worldY);
    const pos = this.measurer.hitTestPoint(metrics, localPoint.x, localPoint.y);
    const [start, end] = this.measurer.findWordBoundary(node.components.text.content, pos);

    this.state.updateEditingCursor(end, start, end);
    this.syncTextareaSelection();
    this.resetBlink();
  }

  handleTripleClick(worldX: number, worldY: number): void {
    const { nodeId } = this.state.getEditingState();
    if (!nodeId) return;

    const metrics = this.getMetrics();
    if (!metrics) return;

    const localPoint = this.worldToLocal(nodeId, worldX, worldY);
    const pos = this.measurer.hitTestPoint(metrics, localPoint.x, localPoint.y);
    const [start, end] = this.measurer.findLineBoundary(metrics, pos);

    this.state.updateEditingCursor(end, start, end);
    this.syncTextareaSelection();
    this.resetBlink();
  }

  resizeToFit(nodeId: string): void {
    this.cachedMetrics = null;
    this.resizeNodeToFit(nodeId);
  }

  private resizeNodeToFit(nodeId: string): void {
    const node = this.state.getGraph().getNode(nodeId);
    if (!node?.components.text) return;

    const autoResize = node.components.text.autoResize ?? 'width';
    if (autoResize === 'fixed') return;

    const metrics = this.getMetrics();
    if (!metrics) return;

    if (autoResize === 'width') {
      this.state.updateComponent(nodeId, 'transform', {
        width: Math.max(1, metrics.maxWidth),
        height: Math.max(1, metrics.totalHeight),
      });
    } else if (autoResize === 'height') {
      this.state.updateComponent(nodeId, 'transform', {
        height: Math.max(1, metrics.totalHeight),
      });
    }
  }

  private worldToLocal(nodeId: string, worldX: number, worldY: number): { x: number; y: number } {
    const graph = this.state.getGraph();
    const wt = getWorldTransform(graph, nodeId);
    const dx = worldX - wt.x;
    const dy = worldY - wt.y;
    if (wt.rotation === 0) return { x: dx, y: dy };
    const rad = -(wt.rotation * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    return { x: dx * cos - dy * sin, y: dx * sin + dy * cos };
  }

  private onInput = (): void => {
    if (this.isComposing) return;

    const { nodeId } = this.state.getEditingState();
    if (!nodeId) return;

    const newContent = this.textarea.value;
    this.state.updateComponent(nodeId, 'text', { content: newContent });
    this.cachedMetrics = null;
    this.resizeNodeToFit(nodeId);

    const cursorPos = this.textarea.selectionEnd ?? newContent.length;
    this.state.updateEditingCursor(cursorPos, null, null);
    this.resetBlink();
  };

  private onCompositionStart = (): void => {
    this.isComposing = true;
  };

  private onCompositionEnd = (): void => {
    this.isComposing = false;
    this.onInput();
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    const { nodeId } = this.state.getEditingState();
    if (!nodeId) return;

    if (e.key === 'Escape') {
      e.preventDefault();
      this.exitEditing();
      return;
    }

    const metrics = this.getMetrics();
    if (!metrics) return;

    const editing = this.state.getEditingState();
    const isMeta = e.metaKey || e.ctrlKey;
    const isShift = e.shiftKey;

    let newPos = editing.cursorPos;
    let handled = false;

    const node = this.state.getGraph().getNode(nodeId);
    const content = node?.components.text?.content ?? '';

    if (e.key === 'ArrowLeft') {
      handled = true;
      if (isMeta) {
        const [lineStart] = this.measurer.findLineBoundary(metrics, editing.cursorPos);
        newPos = lineStart;
      } else {
        newPos = Math.max(0, editing.cursorPos - 1);
      }
    } else if (e.key === 'ArrowRight') {
      handled = true;
      if (isMeta) {
        const [, lineEnd] = this.measurer.findLineBoundary(metrics, editing.cursorPos);
        newPos = lineEnd;
      } else {
        newPos = Math.min(content.length, editing.cursorPos + 1);
      }
    } else if (e.key === 'ArrowUp') {
      handled = true;
      if (isMeta) {
        newPos = 0;
      } else {
        const currentLine = this.measurer.getLineForCursor(metrics, editing.cursorPos);
        if (currentLine > 0) {
          const currentX = this.measurer.getCursorXInLine(metrics, currentLine, editing.cursorPos);
          newPos = this.measurer.findCursorAtX(metrics, currentLine - 1, currentX);
        } else {
          newPos = 0;
        }
      }
    } else if (e.key === 'ArrowDown') {
      handled = true;
      if (isMeta) {
        newPos = content.length;
      } else {
        const currentLine = this.measurer.getLineForCursor(metrics, editing.cursorPos);
        if (currentLine < metrics.lines.length - 1) {
          const currentX = this.measurer.getCursorXInLine(metrics, currentLine, editing.cursorPos);
          newPos = this.measurer.findCursorAtX(metrics, currentLine + 1, currentX);
        } else {
          newPos = content.length;
        }
      }
    } else if (e.key === 'Home') {
      handled = true;
      const [lineStart] = this.measurer.findLineBoundary(metrics, editing.cursorPos);
      newPos = lineStart;
    } else if (e.key === 'End') {
      handled = true;
      const [, lineEnd] = this.measurer.findLineBoundary(metrics, editing.cursorPos);
      newPos = lineEnd;
    } else if (e.key === 'a' && isMeta) {
      handled = true;
      this.state.updateEditingCursor(content.length, 0, content.length);
      this.syncTextareaSelection();
      this.resetBlink();
      e.preventDefault();
      return;
    }

    if (handled) {
      e.preventDefault();

      if (isShift) {
        const anchor = editing.selectionStart !== null
          ? (editing.cursorPos === editing.selectionStart ? editing.selectionEnd! : editing.selectionStart)
          : editing.cursorPos;
        const selStart = Math.min(anchor, newPos);
        const selEnd = Math.max(anchor, newPos);
        if (selStart === selEnd) {
          this.state.updateEditingCursor(newPos, null, null);
        } else {
          this.state.updateEditingCursor(newPos, selStart, selEnd);
        }
      } else {
        if (editing.selectionStart !== null) {
          if (e.key === 'ArrowLeft') newPos = editing.selectionStart;
          else if (e.key === 'ArrowRight') newPos = editing.selectionEnd!;
        }
        this.state.updateEditingCursor(newPos, null, null);
      }

      this.syncTextareaSelection();
      this.resetBlink();
    }
  };

  private syncTextareaSelection(): void {
    const { cursorPos, selectionStart, selectionEnd } = this.state.getEditingState();
    if (selectionStart !== null && selectionEnd !== null) {
      this.textarea.selectionStart = selectionStart;
      this.textarea.selectionEnd = selectionEnd;
    } else {
      this.textarea.selectionStart = cursorPos;
      this.textarea.selectionEnd = cursorPos;
    }
  }

  private startBlink(): void {
    this.stopBlink();
    this.state.setCursorVisible(true);
    this.blinkTimer = setInterval(() => {
      const { cursorVisible } = this.state.getEditingState();
      this.state.setCursorVisible(!cursorVisible);
    }, CURSOR_BLINK_INTERVAL);
  }

  private stopBlink(): void {
    if (this.blinkTimer !== null) {
      clearInterval(this.blinkTimer);
      this.blinkTimer = null;
    }
  }

  private resetBlink(): void {
    this.state.setCursorVisible(true);
    this.startBlink();
  }

  destroy(): void {
    this.unsubscribe?.();
    this.stopBlink();
    this.textarea.removeEventListener('input', this.onInput);
    this.textarea.removeEventListener('keydown', this.onKeyDown);
    this.textarea.removeEventListener('compositionstart', this.onCompositionStart);
    this.textarea.removeEventListener('compositionend', this.onCompositionEnd);
    this.textarea.remove();
  }
}
