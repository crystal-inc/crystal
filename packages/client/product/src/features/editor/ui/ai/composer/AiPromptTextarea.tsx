import {
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  type ComponentPropsWithoutRef,
  type Ref,
} from 'react';

function fitContent(element: HTMLTextAreaElement) {
  const scrollTop = element.scrollTop;
  element.style.height = 'auto';
  element.style.height = `${element.scrollHeight}px`;
  element.scrollTop = scrollTop;
}

/** Native textarea fallback uses the same content height and CSS cap as the rich composer. */
export function AiPromptTextarea({
  inputRef,
  value,
  ...props
}: ComponentPropsWithoutRef<'textarea'> & {
  inputRef?: Ref<HTMLTextAreaElement>;
}) {
  const textarea = useRef<HTMLTextAreaElement | null>(null);
  useImperativeHandle(inputRef, () => textarea.current!, []);
  const bind = useCallback((element: HTMLTextAreaElement | null) => {
    textarea.current = element;
    if (!element) return;
    let width = element.clientWidth;
    const window = element.ownerDocument.defaultView!;
    let frame: number | null = null;
    const observer = new ResizeObserver(() => {
      if (element.clientWidth === width) return;
      width = element.clientWidth;
      if (frame !== null) return;
      // Writing height during ResizeObserver delivery would resize its own
      // observed box. Apply the width-driven reflow after that delivery ends.
      frame = window.requestAnimationFrame(() => {
        frame = null;
        fitContent(element);
      });
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      if (frame !== null) window.cancelAnimationFrame(frame);
      textarea.current = null;
    };
  }, []);
  useLayoutEffect(() => {
    if (textarea.current) fitContent(textarea.current);
  }, [value]);
  return <textarea {...props} ref={bind} rows={1} value={value} />;
}
