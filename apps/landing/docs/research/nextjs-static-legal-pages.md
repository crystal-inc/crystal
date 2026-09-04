# Static legal pages in Next.js App Router

Research date: 2026-09-04. Target stack: Next.js 16.3.3, Vinext 1.0.0-beta.9, React 19, Tailwind CSS v4, Cloudflare Workers.

## Recommendation

Implement the two pages as ordinary, synchronous TSX Server Components under one URL-transparent route group:

```text
src/app/
  (legal)/
    layout.tsx
    privacy/
      page.tsx
    terms/
      page.tsx
```

Use `(legal)/layout.tsx` for the shared readable-width container and legal typography. Keep `app/layout.tsx` as the single root layout. Export a static `Metadata` object from each page and render the legal copy as semantic JSX (or imported typed content rendered as JSX). Do not add `"use client"`, request APIs, `generateStaticParams`, `dynamic = "force-static"`, or `output: "export"` for this task.

This is the smallest surface that works in both Next.js and the current Vinext build. MDX is technically available, but for only two stable documents it adds packages and two build-tool configuration paths. Runtime filesystem reads are less portable on the Worker target and are unnecessary.

## Routing and layouts

- In App Router, a folder is a URL segment and its `page.tsx` default export defines the route. Therefore `privacy/page.tsx` and `terms/page.tsx` produce `/privacy` and `/terms`. [Next.js: Layouts and Pages](https://nextjs.org/docs/app/getting-started/layouts-and-pages)
- A parenthesized folder is a route group: it is omitted from the URL, while its layout still wraps the routes below it. This is exactly the shared-layout seam needed here. Route groups must not create two files that resolve to the same pathname. [Next.js: Route Groups](https://nextjs.org/docs/app/api-reference/file-conventions/route-groups)
- Layouts nest through `children`; only the root layout should own the document-level `<html>` and `<body>` elements in this structure. [Next.js: `layout.js`](https://nextjs.org/docs/app/api-reference/file-conventions/layout)
- Vinext beta.9 explicitly lists App Router pages/layouts and URL-transparent route groups with applying layouts as supported. [Vinext 1.0.0-beta.9 README](https://github.com/cloudflare/vinext/tree/vinext%401.0.0-beta.9#routing)

An alternative is separate `app/privacy/page.tsx` and `app/terms/page.tsx` files that both render a shared component. The route group is preferable if both pages genuinely share page chrome; a literal `app/legal/layout.tsx` would undesirably make `legal` part of the URL.

## Static rendering

Pages and layouts are Server Components by default. Fixed routes that render only static imports and pure synchronous JSX have no request-time dependency and are eligible for prerendering; request APIs and `searchParams` are examples of things that make work request-dependent. [Next.js: Server and Client Components](https://nextjs.org/docs/app/getting-started/server-and-client-components), [Next.js: Cache Components and prerendering](https://nextjs.org/docs/app/getting-started/partial-prerendering)

No static-export setting is needed merely to prerender `/privacy` and `/terms`. `output: "export"` changes deployment mode for the whole application and emits an entirely static site; it would conflict with features elsewhere that need a runtime server. [Next.js: Static Exports](https://nextjs.org/docs/app/guides/static-exports)

Vinext beta.9 claims static generation and static export support, as well as the App Router Metadata API. Its compatibility is not identical to Next.js, so the implementation should still be checked with the app's actual `vinext build`. [Vinext 1.0.0-beta.9 README](https://github.com/cloudflare/vinext/tree/vinext%401.0.0-beta.9#server-features)

## Per-page metadata

Each page should remain a Server Component and declare its own static metadata:

```tsx
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Privacy Policy',
  description: 'How Crystal handles personal data.',
};
```

Use a corresponding static object for Terms. Next.js recommends `metadata` rather than `generateMetadata` when values do not depend on request information. Metadata is resolved across layouts/pages and Next creates the relevant `<head>` tags; metadata exports are supported only in Server Components. [Next.js: `generateMetadata`](https://nextjs.org/docs/app/api-reference/functions/generate-metadata)

Give the two pages unique, descriptive titles. Next.js's route announcer checks `document.title`, then the first `<h1>`, then the pathname, so both a unique metadata title and a clear `<h1>` improve client-side navigation for assistive technology. [Next.js: Accessibility](https://nextjs.org/docs/architecture/accessibility)

## Semantics, accessibility, and scrolling

Use a `<main>` landmark, one descriptive `<h1>`, hierarchical `<h2>`/`<h3>` sections, real `<ul>`/`<ol>` lists, real links, and `<time dateTime="...">` for an effective/updated date when present. An `<article>` inside `<main>` is appropriate when the policy is a self-contained document. React renders standard built-in HTML components and warns that untrusted raw HTML passed through `dangerouslySetInnerHTML` creates an XSS risk. [React: DOM components](https://react.dev/reference/react-dom/components), [React: common components](https://react.dev/reference/react-dom/components/common)

The current global CSS sets `body { overflow: hidden; }`. A legal document must have a working vertical scroll path. Prefer moving that constraint to the landing-page experience that needs it. If that is intentionally out of scope, the legal layout needs a viewport-height (`100dvh`) internal scroll container with `overflow-y: auto`; merely setting `min-height` will not overcome a non-scrolling body. Preserve visible keyboard focus and sufficient text/background contrast; Next's default lint integration includes JSX accessibility checks. [Next.js: Accessibility](https://nextjs.org/docs/architecture/accessibility)

No footer links were requested, so this routing/layout change does not imply adding them.

## Markdown and MDX

MDX is reasonable when prose is the maintained source of truth or needs embedded React components. Official Next.js setup requires:

- `@next/mdx`, `@mdx-js/loader`, `@mdx-js/react`, and `@types/mdx`;
- `pageExtensions` including `md`/`mdx`;
- a root `mdx-components.tsx` for App Router;
- `extension: /\.(md|mdx)$/` if plain `.md` files must be compiled (the default is `.mdx` only).

Next supports file-based MDX routes or importing an MDX module from a TSX page. `@next/mdx` does not parse frontmatter by default. [Next.js: MDX guide](https://nextjs.org/docs/app/guides/mdx)

Vinext beta.9 uses Vite rather than Next's compiler. Its published source detects MDX usage and configures `@mdx-js/rollup`; the package must be available when MDX is present. The automatic scan/transform targets `.mdx`, not the existing `.md` legal drafts, so plain `.md` cannot be assumed to work identically across both builders without additional verified Vite configuration. [Vinext MDX integration](https://github.com/cloudflare/vinext/blob/vinext%401.0.0-beta.9/packages/vinext/src/index.ts), [MDX scan](https://github.com/cloudflare/vinext/blob/vinext%401.0.0-beta.9/packages/vinext/src/utils/mdx-scan.ts), [route file matcher](https://github.com/cloudflare/vinext/blob/vinext%401.0.0-beta.9/packages/vinext/src/routing/file-matcher.ts)

For these two pages, prefer TSX. If avoiding duplicated legal text is more important than configuration simplicity, convert the publishable copies to `.mdx`, import them from the two TSX pages, add the required Next and Vinext/Vite MDX dependencies, and verify both development and production builds.

## Filesystem Markdown implications

A static MDX import is processed and bundled by the build tool; it does not require the deployed server to locate an arbitrary source file. By contrast, `fs`/`globby` directory access is server-only in Next.js. Next documents synchronous filesystem reads as prerenderable work, but that does not guarantee the source file will be present in a different production runtime. [Next.js: MDX guide](https://nextjs.org/docs/app/guides/mdx#frontmatter), [Next.js: Cache Components and prerendering](https://nextjs.org/docs/app/getting-started/partial-prerendering#automatically-prerendered-content)

Vinext's Cloudflare App Router runs the RSC environment in `workerd`, and its beta.9 documentation does not promise that arbitrary repository files read with `node:fs` will be shipped into the deployed Worker. Treat runtime `fs.readFile` as non-portable here. If filesystem Markdown is ever adopted, ensure it is compiled or consumed entirely during the build and confirm the generated artifact contains the copy; do not depend on a path relative to the deployed working directory. [Vinext 1.0.0-beta.9 README: Cloudflare bindings/runtime](https://github.com/cloudflare/vinext/tree/vinext%401.0.0-beta.9#cloudflare-bindings-d1-r2-kv-ai-etc), [Vinext prerender source](https://github.com/cloudflare/vinext/blob/vinext%401.0.0-beta.9/packages/vinext/src/build/prerender.ts)

## Implementation check

After implementation, verify `/privacy` and `/terms` with the project's type check, lint, tests, and `vinext build`; inspect both pages for unique title/description tags, one `<h1>`, heading order, keyboard focus, narrow-screen readability, and actual vertical scrolling. This build verification is especially important because Vinext is still a beta reimplementation rather than the Next.js compiler itself.
