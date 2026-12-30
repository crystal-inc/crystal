import { useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import { orpc } from '@/shared/api/orpc';
import { figmaLinkProblem, type LinkedFigmaFile } from '../importFigmaLink';

/** Up to the next space or link: Figma writes `;` inside the address of a layer in an instance. */
const LINK =
  /(?:https?:\/\/)?(?:www\.)?figma\.com\/(?:design|file|proto)\/[A-Za-z0-9]{10,}[^\s<>"]*?(?=[,;.)\]]*(?:[\s<>"]|$|https?:\/\/))/gi;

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
  // Two addresses can lead to one place, and each import of it would spend a read.
  const places = new Set<string>();
  const found = links.flatMap((link, index): FigmaLink[] => {
    const file = answers[index]?.data ?? null;
    const place = file && `${file.key} ${file.nodeId}`;
    if (place !== null) {
      if (places.has(place)) return [];
      places.add(place);
    }
    const problem = answers[index]?.isError
      ? figmaLinkProblem(answers[index].error)
      : null;
    return [{ link, file, problem }];
  });
  return {
    text,
    write,
    links: found,
    /** Figma has not said yet where every link leads. */
    checking: found.some(({ file, problem }) => !file && !problem),
    /** Text without a single link in it. */
    unknown: text.trim() !== '' && links.length === 0,
  };
}
