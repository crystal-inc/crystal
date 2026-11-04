import { createAnimatePlugin, type AnimateOptions } from 'streamdown';

const REVEAL = {
  animation: 'ai-chat-reveal',
  duration: 280,
  easing: 'ease-out',
  sep: 'word',
  stagger: 0,
} satisfies AnimateOptions;

export interface MarkdownReveal {
  render(
    content: string,
    streaming: boolean,
    host: object,
  ): {
    active: boolean;
    delay: number;
    plugin: ReturnType<typeof createAnimatePlugin>;
  };
}

/** Reveal state belongs to a message, including when chat moves its final answer. */
export function createMarkdownReveal(initialSnapshot = false): MarkdownReveal {
  let committed:
    | {
        content: string;
        length: number;
        baseline: number;
        startedAt: number;
        host: object;
        active: boolean;
      }
    | undefined;
  return {
    render(content: string, streaming: boolean, host: object) {
      const previous = committed;
      const same = previous?.content === content;
      const baseline = same
        ? previous.baseline
        : (previous?.length ?? (initialSnapshot ? Number.MAX_SAFE_INTEGER : 0));
      const elapsed =
        same && previous.host !== host
          ? Math.max(0, Date.now() - previous.startedAt)
          : 0;
      const active = streaming || previous?.active || !initialSnapshot;
      const plugin = createAnimatePlugin(REVEAL);
      plugin.setPrevContentLength(
        elapsed >= REVEAL.duration ? Number.MAX_SAFE_INTEGER : baseline,
      );
      return {
        active,
        delay: -elapsed,
        plugin: {
          ...plugin,
          commit() {
            plugin.commit();
            // Only committed React renders consume text; abandoned renders stay unseen.
            committed = {
              content,
              length: plugin.getLastRenderCharCount(),
              baseline,
              startedAt: same ? previous.startedAt : Date.now(),
              host,
              active,
            };
          },
        },
      };
    },
  };
}
