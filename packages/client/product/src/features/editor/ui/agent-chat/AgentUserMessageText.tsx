import type { AgentFileMention } from '@repo/api-contracts';
import { TextWithLinks } from '@/shared/markdown/TextWithLinks';
import { AiInlineCanvasReference } from '../ai/inline/AiInlineCanvasReference';
import { splitAgentMessageMentions } from '@/features/agent/domain/agentMessageMentions';
import { useCallback, useId, useState, type ReactNode } from 'react';

const VISIBLE_LINES = 16;

/** Clamp visual lines, including wrapping; expanding never changes the stored prompt. */
export function AgentUserMessageText({
  text,
  mentions = [],
  renderMention,
}: {
  text: string;
  mentions?: readonly AgentFileMention[];
  renderMention?(mention: AgentFileMention): ReactNode;
}) {
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const [overflowing, setOverflowing] = useState(false);
  const measure = useCallback((element: HTMLParagraphElement | null) => {
    if (!element) return;
    const update = () => {
      const lineHeight = Number.parseFloat(
        getComputedStyle(element).lineHeight,
      );
      setOverflowing(element.scrollHeight > VISIBLE_LINES * lineHeight + 1);
    };
    const observer = new ResizeObserver(update);
    observer.observe(element);
    update();
    return () => observer.disconnect();
  }, []);
  return (
    <>
      <p
        key={text}
        ref={measure}
        id={id}
        className='whitespace-pre-wrap break-words overflow-hidden'
        style={{ maxHeight: expanded ? undefined : `${VISIBLE_LINES}lh` }}
      >
        {splitAgentMessageMentions(text, renderMention ? mentions : []).map(
          (part, index) => {
            if (typeof part === 'string')
              return <TextWithLinks key={index} text={part} />;
            return 'nodeIds' in part ? (
              <AiInlineCanvasReference key={index} reference={part} />
            ) : (
              <span key={index}>{renderMention?.(part)}</span>
            );
          },
        )}
      </p>
      {overflowing ? (
        <button
          type='button'
          aria-controls={id}
          aria-expanded={expanded}
          className='w-fit text-label text-app-label-muted underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-foreground'
          onClick={() => setExpanded((current) => !current)}
        >
          {expanded ? 'Show less' : 'Show more'}
        </button>
      ) : null}
    </>
  );
}
