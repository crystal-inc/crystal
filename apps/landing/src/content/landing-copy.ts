function deepFreeze<T extends object>(value: T): T {
  for (const child of Object.values(value)) {
    if (child && typeof child === 'object') deepFreeze(child);
  }
  return Object.freeze(value);
}

export const landingCopy = deepFreeze({
  brandName: 'Crystal',
  metadataTitle: 'Crystal — AI UI Design Tool & Collaborative Editor',
  metadataDescription:
    'Design interfaces with AI agents, design autocomplete, and a collaborative canvas. Explore Crystal’s UI design editor and join the waitlist for early access.',
  navigationLabel: 'Main navigation',
  skipLink: 'Skip to content',
  framer: {
    navigation: {
      action: 'Join the waitlist',
    },
    hero: {
      title: 'Less repetition. More imagination.',
      utility: 'Join the waitlist',
      description:
        'Crystal is an AI design editor for user interfaces. Create with AI agents, design autocomplete, and a collaborative canvas — so your ideas get more of your time.',
      contactAction: 'Talk to the team',
      contactHref: 'mailto:hello@crystal.design',
      editorAlt: 'Crystal AI design editor canvas',
    },
  },
} as const);
