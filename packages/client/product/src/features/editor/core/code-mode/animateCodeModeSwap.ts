import { animate } from 'framer-motion';

export type CodeModeSwapAnimation = (
  update: (progress: number) => void,
) => () => void;

/** One bounded clock for the DOM openings, Metal canvas and native browser. */
export const animateCodeModeSwap: CodeModeSwapAnimation = (update) => {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    update(1);
    return () => {};
  }
  const animation = animate(0, 1, {
    duration: 0.24,
    ease: [0.22, 1, 0.36, 1],
    onUpdate: update,
  });
  return () => animation.stop();
};
