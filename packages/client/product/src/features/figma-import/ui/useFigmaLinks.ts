import { useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import { orpc } from '@/shared/api/orpc';
import { figmaLinkProblem, type LinkedFigmaFile } from '../importFigmaLink';

const LINK =
  /(?:https?:\/\/)?(?:www\.)?figma\.com\/(?:design|file|proto)\/[A-Za-z0-9]{10,}[^\s,;]*/gi;

export interface FigmaLink {
  readonly link: string;
  /** Null until Figma answered, or when the link opens nothing. */
  readonly file: LinkedFigmaFile | null;
  readonly problem: string | null;
}

/** The links in what the user pasted, each with the file it leads to. Spends no file reads. */
export function useFigmaLinks(enabled: boolean) {
  const [text, write] = useState('');
  const links = [...new Set(text.match(LINK) ?? [])];
  const answers = useQueries({
    queries: links.map((link) => ({
      ...orpc.designConnections.figma.inspect.queryOptions({ input: { link } }),
      enabled,
      retry: false,
      staleTime: 60_000,
    })),
  });
  return {
    text,
    write,
    links: links.map((link, index): FigmaLink => ({
      link,
      file: answers[index]?.data ?? null,
      problem: answers[index]?.isError
        ? figmaLinkProblem(answers[index].error)
        : null,
    })),
    /** Text without a single link in it. */
    unknown: text.trim() !== '' && links.length === 0,
  };
}
