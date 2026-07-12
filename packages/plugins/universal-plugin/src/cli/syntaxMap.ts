/**
 * Maps a syntactic name a plugin author writes (a method call or a settable
 * property) to a capability-descriptor method key. Extend this table as the
 * universal.* surface grows; keys on the right MUST exist in the descriptor.
 */
export const SYNTAX_TO_METHOD: Record<string, string> = {
  // creation
  createRectangle: 'node.create',
  createEllipse: 'node.create',
  createFrame: 'node.create',
  createBoard: 'node.create',
  createText: 'node.create',
  createLine: 'node.create.line',
  // structure
  remove: 'node.remove',
  appendChild: 'node.reparent',
  // transform (settable props + resize)
  x: 'node.transform',
  y: 'node.transform',
  width: 'node.transform',
  height: 'node.transform',
  rotation: 'node.transform',
  resize: 'node.transform',
  name: 'node.transform',
  // appearance
  opacity: 'node.opacity',
  visible: 'node.visible',
  locked: 'node.locked',
  blendMode: 'node.blendMode',
  cornerRadius: 'node.cornerRadius',
  // paint — a settable `fills` maps to the gradient-capable key (the widest
  // fill capability); a pure-solid classification is a runtime concern.
  fills: 'node.gradientFill',
  strokes: 'node.solidStroke',
  // text / selection / plugin data / variables
  characters: 'text.characters',
  selection: 'selection.read',
  setPluginData: 'pluginData.set',
  setVariable: 'variables.set',
  // host-specific
  booleanOp: 'node.booleanOp',
  addFlexLayout: 'node.autoLayoutFlex',
  addGridLayout: 'node.autoLayoutGrid',
};
