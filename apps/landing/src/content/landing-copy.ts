function deepFreeze<T extends object>(value: T): T {
  for (const child of Object.values(value)) {
    if (child && typeof child === 'object') deepFreeze(child);
  }
  return Object.freeze(value);
}

export const landingCopy = deepFreeze({
  brandName: 'Crystal',
  metadataTitle: 'Lorem ipsum',
  metadataDescription: 'Lorem ipsum dolor sit amet',
  navigationLabel: 'Lorem ipsum',
  skipLink: 'Lorem ipsum dolor sit',
  framer: {
    navigation: {
      links: ['Lorem ipsum', 'Dolor sit', 'Amet consectetur', 'Adipiscing elit'],
      secondary: 'Lorem ipsum',
      action: 'Dolor sit amet',
    },
    hero: {
      title: 'Lorem ipsum dolor sit amet consectetur adipiscing elit',
      primary: 'Lorem ipsum dolor',
      secondary: 'Dolor sit amet',
      utility: 'Lorem ipsum dolor sit amet consectetur',
      theaterHeading: 'Lorem ipsum',
      editorAlt: 'Lorem ipsum dolor sit amet consectetur',
      agentAlt: 'Dolor sit amet consectetur adipiscing elit',
    },
    wordmarks: [
      'Lorem', 'Ipsum', 'Dolor', 'Amet', 'Consectetur', 'Adipiscing', 'Eiusmod', 'Aliqua',
    ],
    workflow: {
      title: 'Lorem ipsum dolor sit amet consectetur',
      action: 'Lorem ipsum dolor',
      chapters: [
        { title: 'Lorem ipsum dolor', support: 'Lorem ipsum dolor sit amet consectetur adipiscing elit', action: 'Dolor sit amet' },
        { title: 'Dolor sit amet', support: 'Consectetur adipiscing elit sed do eiusmod tempor', action: 'Lorem ipsum' },
        { title: 'Consectetur adipiscing', support: 'Sed do eiusmod tempor incididunt ut labore et dolore', action: 'Dolor sit' },
        { title: 'Eiusmod tempor', support: 'Lorem ipsum dolor sit amet consectetur adipiscing', action: 'Amet consectetur' },
      ],
    },
    platform: {
      title: 'Lorem ipsum dolor sit amet consectetur',
      tiles: [
        'Lorem ipsum', 'Dolor sit', 'Amet consectetur', 'Adipiscing elit', 'Sed do',
        'Eiusmod tempor', 'Incididunt ut', 'Labore et', 'Dolore magna', 'Aliqua lorem',
      ],
    },
    gallery: {
      title: 'Lorem ipsum dolor',
      action: 'Dolor sit amet',
      tiles: ['Lorem ipsum', 'Dolor sit', 'Amet consectetur', 'Adipiscing elit', 'Sed do', 'Eiusmod tempor', 'Labore et', 'Magna aliqua'],
    },
    proof: {
      sequenceCaptions: ['Lorem ipsum', 'Dolor sit amet', 'Amet consectetur'],
      chapters: [
        { title: 'Lorem ipsum dolor sit amet', support: 'Consectetur adipiscing elit sed do eiusmod tempor' },
        { title: 'Dolor sit amet consectetur', support: 'Lorem ipsum dolor sit amet adipiscing elit' },
        { title: 'Consectetur adipiscing elit', support: 'Sed do eiusmod tempor incididunt ut labore' },
      ],
    },
    closing: {
      title: 'Lorem ipsum dolor sit amet',
      prompt: 'Lorem ipsum dolor sit amet consectetur',
      utility: 'Dolor sit amet',
    },
    footer: {
      groups: [
        ['Lorem ipsum', 'Dolor sit', 'Amet consectetur'],
        ['Adipiscing elit', 'Sed do', 'Eiusmod tempor'],
        ['Incididunt ut', 'Labore et', 'Dolore magna'],
      ],
    },
  },
} as const);
