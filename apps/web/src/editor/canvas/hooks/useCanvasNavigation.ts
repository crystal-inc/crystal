import { useEffect, useRef } from 'react';
import Konva from 'konva';
import { useViewportStore } from '@/store/viewport';
import { MIN_SCALE, MAX_SCALE, ZOOM_SENSITIVITY } from '@/constants/canvas';

export function useCanvasNavigation(
  stageRef: React.RefObject<Konva.Stage | null>,
) {
  const spaceHeld = useRef(false);
  const isPanning = useRef(false);
  const lastPointer = useRef({ x: 0, y: 0 });

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;

    const container = stage.container();

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const { x, y, scale } = useViewportStore.getState();

      const isZoom = e.ctrlKey || e.metaKey;

      if (isZoom) {
        // Pinch-to-zoom on trackpad sends ctrl+wheel with fractional deltaY
        const direction = e.deltaY > 0 ? -1 : 1;
        const factor =
          ZOOM_SENSITIVITY ** (direction * Math.abs(e.deltaY) * 0.1);
        const newScale = Math.min(
          MAX_SCALE,
          Math.max(MIN_SCALE, scale * factor),
        );

        // Zoom toward cursor position
        const pointer = { x: e.offsetX, y: e.offsetY };
        const mousePointTo = {
          x: (pointer.x - x) / scale,
          y: (pointer.y - y) / scale,
        };

        useViewportStore.getState().setViewport({
          scale: newScale,
          x: pointer.x - mousePointTo.x * newScale,
          y: pointer.y - mousePointTo.y * newScale,
        });
      } else {
        // Plain two-finger scroll = pan
        useViewportStore.getState().setViewport({
          x: x - e.deltaX,
          y: y - e.deltaY,
        });
      }
    };

    const onMouseDown = (e: MouseEvent) => {
      // Middle mouse button (button 1) or space+LMB (button 0)
      if (e.button === 1 || (e.button === 0 && spaceHeld.current)) {
        isPanning.current = true;
        lastPointer.current = { x: e.clientX, y: e.clientY };
        container.style.cursor = 'grabbing';
        e.preventDefault();
      }
    };

    const onMouseMove = (e: MouseEvent) => {
      if (!isPanning.current) return;

      const dx = e.clientX - lastPointer.current.x;
      const dy = e.clientY - lastPointer.current.y;
      lastPointer.current = { x: e.clientX, y: e.clientY };

      const { x, y } = useViewportStore.getState();
      useViewportStore.getState().setViewport({
        x: x + dx,
        y: y + dy,
      });
    };

    const onMouseUp = () => {
      if (isPanning.current) {
        isPanning.current = false;
        container.style.cursor = spaceHeld.current ? 'grab' : 'default';
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !e.repeat) {
        spaceHeld.current = true;
        container.style.cursor = 'grab';
        e.preventDefault();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        spaceHeld.current = false;
        if (!isPanning.current) {
          container.style.cursor = 'default';
        }
      }
    };

    container.addEventListener('wheel', onWheel, { passive: false });
    container.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    // Make container focusable for keyboard events
    container.tabIndex = 0;
    container.style.outline = 'none';

    return () => {
      container.removeEventListener('wheel', onWheel);
      container.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [stageRef]);
}
