import { useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import { orpc } from '@/shared/api/orpc';
import { orpcErrorCode } from '@/shared/api/orpcError';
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

const placeOf = ({ key, nodeId }: LinkedFigmaFile) => `${key} ${nodeId}`;

/** The links the user added, each with the file it leads to. Spends no file reads. */
export function useFigmaLinks(enabled: boolean) {
  const [links, setLinks] = useState<readonly string[]>([]);
  const answers = useQueries({
    queries: links.map((link) => ({
      ...orpc.designConnections.figma.inspect.queryOptions({ input: { link } }),
      enabled,
      retry: false,
      staleTime: 60_000,
    })),
  });
  const added = links.map((link, index): FigmaLink => {
    const { data, isError, error } = answers[index]!;
    return {
      link,
      file: data ?? null,
      problem: isError ? figmaLinkProblem(error) : null,
    };
  });
  // Two addresses can lead to one place, and each import of it would spend a read.
  const places = new Set<string>();
  const found = added.filter(({ file }) => {
    if (!file) return true;
    const place = placeOf(file);
    return !places.has(place) && !!places.add(place);
  });
  return {
    links: found,
    /** Adds every link in the text; answers whether there was one. */
    add: (text: string): boolean => {
      const more = text.match(LINK) ?? [];
      setLinks((current) => [...new Set([...current, ...more])]);
      return more.length > 0;
    },
    /** Takes away the link, and any other to the same place. */
    remove: ({ link, file }: FigmaLink) => {
      const gone = added.filter(
        (other) =>
          other.link === link ||
          (file && other.file && placeOf(other.file) === placeOf(file)),
      );
      setLinks((current) =>
        current.filter((kept) => !gone.some((other) => other.link === kept)),
      );
    },
    /** Figma has not said yet where every link leads. */
    checking: found.some(({ file, problem }) => !file && !problem),
    /** The connection ended in Figma. */
    ended: answers.some(
      ({ error }) => orpcErrorCode(error) === 'DESIGN_TOOL_NOT_CONNECTED',
    ),
  };
}
