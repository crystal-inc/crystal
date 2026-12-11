import { BodyLink, Callout, Figure, Kbd, Related, Steps } from './mdx';

/**
 * The components a docs page's or a post's body is rendered with. A server
 * module, so the page can hand the body each one (mdx.tsx is the client's).
 */
export const MDX_COMPONENTS = {
  a: BodyLink,
  Callout,
  Figure,
  Kbd,
  Related,
  Steps,
};
