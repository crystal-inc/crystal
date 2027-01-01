import { useState } from 'react';
import { useQueries, useQueryClient } from '@tanstack/react-query';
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
const inspection = (link: string) => ({
  ...orpc.designConnections.figma.inspect.queryOptions({ input: { link } }),
  retry: false,
  staleTime: 60_000,
});

/**
 * The links the user added, each with the file it leads to once an account is `connected`. Spends
 * no file reads.
 */
export function useFigmaLinks(connected: boolean) {
  const client = useQueryClient();
  const [links, setLinks] = useState<readonly string[]>([]);
  const answers = useQueries({
    queries: links.map((link) => ({
      ...inspection(link),
      enabled: connected,
    })),
  });
  const ended = answers.some(
    ({ error }) => orpcErrorCode(error) === 'DESIGN_TOOL_NOT_CONNECTED',
  );
  const added = links.map((link, index): FigmaLink => {
    const { data, isError, error } = answers[index]!;
    return {
      link,
      file: data ?? null,
      problem: isError && !ended ? figmaLinkProblem(error) : null,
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
    ended,
    /** Every place the links lead to, or null when one of them opens nothing. */
    lookUp: async (): Promise<readonly LinkedFigmaFile[] | null> => {
      try {
        const files = await Promise.all(
          links.map((link) => client.fetchQuery(inspection(link))),
        );
        return [
          ...new Map(files.map((file) => [placeOf(file), file])).values(),
        ];
      } catch {
        // The link's own row says why.
        return null;
      }
    },
  };
}
