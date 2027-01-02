/**
 * Every word of the site in English: the source the other languages
 * (`src/content/i18n/<locale>.ts`) translate, key for key. Hrefs, ids and
 * addresses are the same in every language.
 */
export const landingCopy = {
  brandName: 'Crystal',
  metadataTitle: 'Crystal: the open-source AI design tool',
  metadataDescription:
    'Crystal is a free, open-source design tool with an AI agent built in. Design interfaces with Claude Code, Codex, Gemini CLI and dozens more agents. Download for Mac.',
  navigationLabel: 'Main navigation',
  menuLabel: 'Menu',
  navigationAction: 'Download',
  sourceAction: 'GitHub',
  sourceHref: 'https://github.com/crystal-inc/crystal',
  /** Crystal's account on X. */
  xHandle: '@crystal_dsgn',
  xHref: 'https://x.com/crystal_dsgn',
  skipLink: 'Skip to content',
  /** The header's centre: two menus, then two plain links. */
  navigation: {
    /** Its groups and links are the docs' sections and pages (content/docs/pages.ts). */
    product: {
      label: 'Product',
      footer: [
        { label: 'All docs', href: '/docs' },
        { label: 'Download for Mac', href: '/download' },
      ],
    },
    menus: [
      {
        label: 'Resources',
        links: [
          { label: 'Docs', href: '/docs' },
          { label: 'Blog', href: '/blog' },
          { label: 'GitHub', href: 'https://github.com/crystal-inc/crystal' },
        ],
      },
    ],
    links: [
      { label: 'Pricing', href: '/pricing' },
      { label: 'Contact us', href: '/contact' },
    ],
  },
  framer: {
    hero: {
      title: 'An open source\nagentic design editor.',
      description:
        'Iterate fast with your agents while you stay in control.\nThey work in real layers, frames and components, so every change is yours to edit.',
      primaryAction: 'Download for Mac',
      secondaryAction: 'Star on GitHub',
      editorAlt:
        'The Crystal editor: an agent designs a landing page on the canvas, then its mobile version and three more takes on the hero',
    },
  },
  /** The hero's editor once scrolled to: the chat beside it, or Claude Code over MCP. */
  agentSection: {
    title: 'Design with an agent.',
    lead: 'Describe a screen and it builds it on your canvas, in real layers.',
    window: {
      alt: 'A Crystal agent building a pricing page for Lumen on the canvas while it reports its changes in the chat',
    },
    terminal: {
      alt: 'Claude Code in a terminal, building the same page in Crystal over MCP',
    },
    /** What drives the canvas: the editor's agent, or a coding agent over MCP. */
    modes: {
      label: 'Where the agent works',
      chat: 'Build in chat',
      mcp: 'MCP',
    },
  },
  directions: {
    title: 'Try every direction.',
    lead: 'Ask for a style and get a dozen. Keep the one that works.',
    keysLabel: 'One button in many styles',
    /** The button every key shows, each in its own style. */
    button: 'Start free',
    // Each key's legend names the direction its button is drawn in: all of
    // them Lumen's, the product the hero's editor is designing.
    variants: [
      { id: 'pill', name: 'Pill' },
      { id: 'ghost', name: 'Ghost' },
      { id: 'cobalt', name: 'Cobalt' },
      { id: 'shader', name: 'Shader' },
      { id: 'arrow', name: 'Arrow' },
      { id: 'focus', name: 'Focus' },
      { id: 'large', name: 'Large' },
      { id: 'soft', name: 'Soft' },
      { id: 'mark', name: 'Mark' },
      { id: 'outline', name: 'Outline' },
    ],
    // The styles a blank key comes up with when clicked, in turn.
    generated: [
      { id: 'square', name: 'Square' },
      { id: 'link', name: 'Link' },
      { id: 'badge', name: 'Badge' },
      { id: 'gradient', name: 'Gradient' },
      { id: 'raised', name: 'Raised' },
      { id: 'mono', name: 'Mono' },
      { id: 'split', name: 'Split' },
      { id: 'dashed', name: 'Dashed' },
    ],
  },
  effects: {
    title: 'A canvas without limits.',
    lead: 'Your agent writes GPU programs straight into Crystal’s native renderer.',
    panelsLabel: 'GPU effects',
    items: [
      {
        id: 'light',
        name: 'Fills',
        description: 'Light, grain and colour no fill panel can make.',
      },
      {
        id: 'flow',
        name: 'Motion',
        description: 'Effects that move, frame by frame, right on the canvas.',
      },
      {
        id: 'lens',
        name: 'Interaction',
        description: 'Surfaces that answer the pointer. Move yours over it.',
      },
    ],
  },
  toolkit: {
    title: 'Everything you expect from a design tool.',
    lead: 'Components, tokens and auto layout. With an agent beside you.',
    /** The agent tile's scene: the page as it is built, then a card selected. */
    agentAlt:
      'The Crystal editor: a pricing page for Lumen built frame by frame, its layers listed as they land, then a plan card selected with its component properties',
    // Each capability in the editor's words, then one sentence on what it
    // gives you. Statements about the product are checked against it.
    rows: [
      {
        id: 'agent',
        capability: 'An agent that edits real layers, frames and components',
        detail: 'Whatever it makes stays yours to edit by hand.',
      },
      {
        id: 'mcp',
        capability: 'Free, unlimited MCP for your own agents',
        detail:
          'Connect Claude Code, Cursor or your own agent to the same canvas.',
      },
      {
        id: 'plan',
        capability: 'Runs on the agent you already have',
        detail:
          'Claude Code, Codex, OpenCode and 37 more. No credits to buy and no second bill.',
      },
      {
        id: 'components',
        capability: 'Components, variants and tokens',
        detail: 'Change the main component and every instance follows.',
      },
      {
        id: 'layout',
        capability: 'Auto layout, constraints and column grids',
        detail: 'Frames resize the way you expect.',
      },
      {
        id: 'themes',
        capability: 'Light and dark themes from one set of tokens',
        detail: 'Colours stay bound to their tokens, never copied by hand.',
      },
    ],
  },
  faq: {
    title: 'Questions, answered.',
    lead: 'What designers ask before they switch.',
    items: [
      {
        question: 'What is Crystal?',
        answer:
          'A design tool for interfaces, built from the ground up to work with AI agents. You and the agent work on the same canvas, in the same layers, frames and components, so whatever it makes stays yours to edit.',
      },
      {
        question: 'How is Crystal different from Figma?',
        answer:
          'It will feel familiar: components, variants, tokens, auto layout and constraints work the way you expect. The difference is that Crystal was built for an agent to work in from the start, and its native renderer lets the agent write GPU programs for effects an ordinary editor cannot draw.',
      },
      {
        question: 'Do I need to know how to code?',
        answer:
          'No. You describe what you want and the agent builds it in real layers. You refine it by hand, the way you would in any design tool.',
      },
      {
        question: 'Which AI does the agent run on?',
        answer:
          'On the coding agent you already use: Claude Code, Codex, Gemini CLI, Mistral Vibe, OpenCode and dozens more, each signed in with your own plan or API key. No credits to buy and no second bill. You can also connect any client through Crystal’s free, unlimited MCP server.',
      },
      {
        question: 'What are GPU effects?',
        answer:
          'Small programs the agent writes for a fill or an effect, which run in Crystal’s renderer: light, grain, motion, surfaces that react to the pointer. Every value it exposes is a control you can tune in the properties panel.',
      },
      {
        question: 'Can I bring my Figma files?',
        answer: 'Yes. Crystal imports Figma files.',
      },
      {
        question: 'Where are my files kept?',
        answer:
          'On your Mac. Crystal is a local app: your files live in a library on your disk and open without a connection. Nothing from a file is sent to Crystal’s servers; your AI provider receives only what the agent sends it.',
      },
      {
        question: 'Is it free?',
        answer:
          'Yes. Every feature is free, with no seats and no plans, and the source is on GitHub under the GNU AGPL v3. Crystal runs on any Mac, Apple Silicon or Intel; a Windows version is in the works.',
      },
    ],
  },
  /** /download: the installers under a Mac's Dock (download-page.tsx). */
  download: {
    metadataTitle: 'Download Crystal',
    metadataDescription:
      'Get the latest stable release of Crystal for a Mac with Apple Silicon or Intel.',
    heading: 'Download Crystal.',
    headingLead: 'Made for your Mac.',
    lead: 'Free and open source, for Apple Silicon and Intel.',
    /** Before the release's version number. */
    version: 'Version',
    feedback: 'Found a bug?',
    feedbackAction: 'Tell us',
  },
  /** The download among its ghosts, closing the page (download-section.tsx). */
  downloadSection: {
    title: 'Start designing today.',
    lead: 'The beta is free on any Mac, Apple Silicon or Intel.',
    action: 'Download beta',
  },
  /** /download on Windows and Linux, in the Mac page's place (download-page.tsx). */
  waitlist: {
    /** `{system}` is Windows, Linux or `anySystem`. */
    title: 'Crystal for {system}.',
    /** From a Mac or a phone, whose browser names neither. */
    anySystem: 'Windows and Linux',
    titleLead: 'Coming soon.',
    lead: 'We’re working on it. Leave your email and we’ll tell you when you can download it.',
    /** On the landing and the Mac's /download, before `join` as a link. */
    linkLead: 'On Windows or Linux?',
    /** The link, and the form's button. */
    join: 'Join the waitlist',
    joining: 'Joining…',
    joined: 'You’re on the list.',
    joinedLead: 'We’ll email {email} when it’s ready.',
    /** Followed by `invite.retry`. */
    failed: 'We couldn’t add you to the waitlist.',
    /** Before the link to the Mac's download. */
    macLead: 'On a Mac?',
  },
  /** /contact: a message window addressed to the team, and two more ways. */
  contact: {
    metadataTitle: 'Contact - Crystal',
    metadataDescription:
      'Talk to the Crystal team: write to hello@crystal.design, get help at support@crystal.design, or report a bug on GitHub.',
    /** The page's title, set as the landing's section titles. */
    heading: 'Contact.',
    headingLead: 'Talk to the team.',
    /** Under it, a mail window addressed to the team, as pricing has its chat. */
    message: {
      label: 'Write to the Crystal team',
      window: 'New message',
      to: 'hello@crystal.design',
      subjectLabel: 'Subject',
      /** Also the subject sent when the reader leaves it empty. */
      subject: 'Hello from a designer',
      bodyLabel: 'Message',
      bodyPlaceholder:
        'Tell us what you design, what you’d like Crystal to do, or how your team could use it.',
      send: 'Send',
      sendNote: 'Opens in your mail app',
    },
    /** Under the window, the two other ways to write: mail and X. */
    channelsLabel: 'Other ways to write to us',
    xLabel: 'Write to us on X',
    support: {
      label: 'Trouble with the app?',
      address: 'support@crystal.design',
    },
    bug: {
      label: 'Found a bug?',
      action: 'Report it on GitHub',
      href: 'https://github.com/crystal-inc/crystal/issues/new/choose',
    },
  },
  pricing: {
    metadataTitle: 'Pricing - Crystal',
    metadataDescription:
      'Crystal is free and open source: no seats, no plans, no credits. The agent runs on the AI plan you already have, and the source is on GitHub under the GNU AGPL v3.',
    /** The page's title, set as the landing's section titles. */
    heading: 'Pricing.',
    headingLead: 'Use it for free.',
    /** Under it, a short chat: the question, then Crystal's answer. */
    question: 'Price?',
    title: 'You can use Crystal for free,\nand it’s open source.',
    lead: 'No seats, no plans, no credits. Download it, read the code, make it yours.',
    sourceAction: 'Check it out on GitHub',
    downloadAction: 'Download for Mac',
  },
  footer: {
    copyright: 'Crystal',
    columns: [
      {
        title: 'Product',
        links: [
          { label: 'Download', href: '/download' },
          { label: 'Pricing', href: '/pricing' },
        ],
      },
      {
        title: 'Resources',
        links: [
          { label: 'Docs', href: '/docs' },
          { label: 'Blog', href: '/blog' },
          { label: 'Contact', href: '/contact' },
        ],
      },
      {
        title: 'Community',
        links: [
          {
            label: 'GitHub',
            href: 'https://github.com/crystal-inc/crystal',
            external: true,
          },
          { label: 'X', href: 'https://x.com/crystal_dsgn', external: true },
          {
            label: 'Report a bug',
            href: 'https://github.com/crystal-inc/crystal/issues/new/choose',
            external: true,
          },
        ],
      },
      {
        title: 'Legal',
        links: [
          { label: 'Terms of service', href: '/terms' },
          { label: 'Privacy policy', href: '/privacy' },
        ],
      },
    ],
  },
  blog: {
    navigationLabel: 'Our Blog',
    /** Leads the newest post's title in the navigation. */
    navigationNew: 'New',
    /** The index's heading, set as a statement like the landing's sections. */
    heading: 'Blog.',
    lead: 'Notes from the people building Crystal: how the product works, what we ship and why.',
    metadataTitle: 'Blog - Crystal',
    metadataDescription:
      'Product notes, releases and design thinking from the team building Crystal, the design tool with an AI agent built in.',
    empty: 'Nothing published yet. The first posts are on their way.',
    allPosts: 'All posts',
    rss: 'RSS',
    draft: 'Draft',
  },
  docs: {
    title: 'Docs',
    /** The home's heading, set as a statement like the landing's sections. */
    heading: 'Docs.',
    lead: 'How Crystal works: the canvas, the agent, and your files.',
    metadataTitle: 'Docs - Crystal',
    metadataDescription:
      'Learn Crystal, the design tool with an AI agent built in: frames and auto layout, components, tokens, the built-in agent, connecting your own over MCP, and your files.',
    /** Names the sidebar for screen readers. */
    sidebarLabel: 'Docs pages',
    breadcrumbLabel: 'Breadcrumb',
    pagerLabel: 'More docs',
    tocLabel: 'On this page',
    searchLabel: 'Search docs',
    searchPlaceholder: 'Search the docs…',
    searchEmpty: 'No page matches that. Try fewer words.',
    startHere: 'Start here',
    previous: 'Previous',
    next: 'Next',
    /** The labels of a docs page's asides (docs/mdx.tsx Callout). */
    callouts: { note: 'Note', tip: 'Tip', warning: 'Heads up' },
    /** The button that copies a docs page for an AI chat, its menu, and what
     * the chat it opens is asked (docs/copy-page.tsx). */
    copyPage: {
      copy: 'Copy page',
      copied: 'Copied',
      failed: 'Couldn’t copy',
      menuLabel: 'More ways to use this page',
      viewMarkdown: 'View as Markdown',
      openInClaude: 'Open in Claude',
      openInChatGpt: 'Open in ChatGPT',
      prompt: 'Read {url} so I can ask questions about it.',
    },
  },
  /**
   * The docs' sections and pages (content/docs/pages.ts orders them): each
   * section's title and line, each page's title, its line, and its name in
   * the header's Product menu when the title reads too long or too plain.
   */
  docPages: {
    editor: {
      title: 'The canvas',
      description: 'Draw, lay out and build a design system in the editor.',
      pages: {
        'frames-and-auto-layout': {
          title: 'Frames and auto layout',
          menuLabel: 'Frames & auto layout',
          description:
            'Group layers in frames and let auto layout size and space them.',
        },
        vectors: {
          title: 'Vectors',
          menuLabel: 'Vector editing',
          description: 'Draw and edit paths, and combine shapes.',
        },
        components: {
          title: 'Components',
          description:
            'Turn a design into a component and reuse it as instances.',
        },
        programs: {
          title: 'Programs',
          menuLabel: 'Programs & shaders',
          description:
            'Shader fills and effects an agent writes for you, with knobs to tune them.',
        },
        'design-tokens': {
          title: 'Design tokens',
          description:
            'Colors, sizes and type as tokens, with themes for light, dark and more.',
        },
      },
    },
    agents: {
      title: 'Working with agents',
      description: 'Design with the built-in agent, or connect your own.',
      pages: {
        'built-in-agent': {
          title: 'The built-in agent',
          description:
            'Describe a screen and the agent builds it on your canvas, in real layers.',
        },
        'connect-your-agent': {
          title: 'Connect your own agent',
          menuLabel: 'Bring your own agent',
          description:
            'Let Claude Code, Codex, Cursor or any MCP client edit the canvas.',
        },
        'crystal-format': {
          title: 'The .crystal format',
          description: 'The text format agents read and write a design in.',
        },
      },
    },
    files: {
      title: 'Files & export',
      description: 'Keep, bring in and send out your work.',
      pages: {
        'files-and-pages': {
          title: 'Files and pages',
          menuLabel: 'Files & pages',
          description: 'How a Crystal file holds its pages and canvases.',
        },
        import: {
          title: 'Import',
          menuLabel: 'Import from Figma & web',
          description:
            'Bring a design in from Figma, Paper, a .crystal file or a web page.',
        },
        export: {
          title: 'Export',
          description:
            'Send a design out as images, PDF, video or a .crystal file.',
        },
        'mac-app': {
          title: 'The Mac app',
          description: 'Crystal on your Mac, with your files on your disk.',
        },
      },
    },
  },
  /** Each blog post's words (content/blog/posts.ts holds its date and slug). */
  blogPosts: {
    'introducing-crystal': {
      title: 'Introducing Crystal',
      description:
        'A design tool with an AI agent built in: one canvas where you and the agent edit the same layers.',
      author: 'Crystal team',
    },
  },
  /** The installers on /download (mac-download-options.tsx). */
  macDownload: {
    appleSilicon: 'Apple Silicon',
    intel: 'Intel',
    /** `{chip}` is the chip's name. */
    downloadFor: 'Download for {chip}',
    otherVersion: 'Other version',
    chooseVersion: 'Choose your Mac version',
    chipHint: 'To find your chip, choose Apple menu → About This Mac.',
    unsupported: 'Only macOS is supported',
    unavailable: 'The Mac installers are temporarily unavailable.',
    tryAgain: 'Try again',
  },
  /** /invite (access-invite-form.tsx, invite-confirmation.tsx). */
  invite: {
    metadataTitle: 'Crystal invitation',
    label: 'Your invitation',
    title: 'You’re invited to Crystal.',
    description:
      'Enter your email to get access and receive the Mac download link.',
    formLabel: 'Get access to Crystal',
    emailLabel: 'Email address',
    submit: 'Get access',
    submitting: 'Getting access…',
    loadingTitle: 'Crystal invitation',
    loading: 'Opening your invitation…',
    unavailableTitle: 'This invitation is unavailable.',
    unavailable: 'Ask the organizer for a new invitation.',
    failedTitle: 'Couldn’t open your invitation.',
    retry: 'Please try again in a moment.',
    /** Followed by `retry`. */
    submitFailed: 'We couldn’t submit your request.',
    invalidEmail: 'Enter a valid email address.',
    tryAgain: 'Try again',
    confirmation: 'Check your email',
  },
  /** Words the site's frame uses on every page. */
  common: {
    home: 'Crystal home',
    footerLabel: 'Footer',
    legalLabel: 'Legal',
    terms: 'Terms',
    privacy: 'Privacy',
    goBack: 'Go back',
    /** The footer's language switcher. */
    language: 'Language',
    notFoundTitle: 'Page not found.',
    notFoundLead: 'The page you’re looking for isn’t here.',
    notFoundAction: 'Back to Crystal',
  },
} as const;
