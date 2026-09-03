function deepFreeze<T extends object>(value: T): T {
  for (const child of Object.values(value)) {
    if (child && typeof child === 'object') deepFreeze(child);
  }
  return Object.freeze(value);
}

export const landingCopy = deepFreeze({
  brandName: 'Crystal',
  metadataTitle: 'Crystal — Redefining the way you design',
  metadataDescription: 'Turn ideas into editable interfaces with an AI design agent built directly into your canvas.',
  navigationLabel: 'Main navigation',
  skipLink: 'Skip to content',
  framer: {
    navigation: {
      action: 'Join waitlist',
    },
    hero: {
      title: 'Redefining the way you design',
      utility: 'Join waitlist to find out more',
      editorAlt: 'Crystal AI design editor canvas',
    },
  },
} as const);
