/**
 * The component-system members a fake `HostAdapter` needs but does not exercise.
 *
 * `HostAdapter` is a total contract on purpose — that totality is what makes
 * forgetting a host impossible — so every fake has to answer all six members
 * even when the test it serves is about fills or flushes. Spreading ONE stub
 * beats pasting the same twelve lines into each fake, where they drift and where
 * a reader has to check whether the differences mean anything.
 *
 * The mutators THROW rather than returning a dummy handle: a fake that quietly
 * answered would let a test claim a component was made when nothing was, which
 * is the one thing a fake must never do. The validators are silent, because a
 * handle-free pre-flight has nothing to object to.
 */
export const componentStubs = {
  createComponent: (): never => {
    throw new Error('this fake does not make components');
  },
  createComponentSet: (): never => {
    throw new Error('this fake does not make component sets');
  },
  createInstance: (): never => {
    throw new Error('this fake does not make instances');
  },
  assertComponent: (): void => {},
  assertComponentSet: (): void => {},
  assertInstance: (): void => {},
} as const;
