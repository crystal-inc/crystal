/**
 * The general kinds of import warning product analytics counts. An importer's
 * own warning is classified into one of these (the classifier lives with the
 * importers); one it cannot place is `other`, named by its `detail`. The text
 * of a warning is never sent: it can hold layer, font or page names.
 */
export const IMPORT_WARNING_CODES = {
  'page-capture':
    'The web page was not captured whole: truncated, over a capture limit, requests blocked, or only partly extracted.',
  'unsupported-element':
    'An element type the importer cannot represent was skipped or replaced.',
  style:
    'A fill, stroke, effect, corner or blend mode was approximated or dropped.',
  image: 'An image could not be read, decoded or embedded.',
  font: 'A font could not be embedded or was replaced.',
  text: 'Text content or its formatting was simplified.',
  layout:
    'Auto layout, constraints, geometry or a transform was approximated or rounded.',
  component: 'A component, variant or component property was simplified.',
  interaction: 'An interaction or scroll behavior could not be reproduced.',
  other: 'A warning not classified above; its `detail` names the kind.',
} as const;

export type ImportWarningCode = keyof typeof IMPORT_WARNING_CODES;

export const IMPORT_WARNING_CODE_LIST = Object.keys(IMPORT_WARNING_CODES) as [
  ImportWarningCode,
  ...ImportWarningCode[],
];

/** Where an import came from. */
export const IMPORT_SOURCES = [
  'web',
  'crystal',
  'figma',
  'penpot',
  'html',
  'paper',
] as const;
export type ImportSource = (typeof IMPORT_SOURCES)[number];
