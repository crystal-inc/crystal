export const ORDINARY_CREATION_SPECS = [
  'specs/editor/creation/create-arrow.e2e.ts',
  'specs/editor/creation/create-ellipse.e2e.ts',
  'specs/editor/creation/create-frame.e2e.ts',
  'specs/editor/creation/create-line.e2e.ts',
  'specs/editor/creation/create-polygon.e2e.ts',
  'specs/editor/creation/create-rectangle.e2e.ts',
  'specs/editor/creation/create-section.e2e.ts',
  'specs/editor/creation/create-slice.e2e.ts',
  'specs/editor/creation/create-star.e2e.ts',
  'specs/editor/creation/frame-held-capture.e2e.ts',
  'specs/editor/creation/text/font-family-paint.e2e.ts',
  'specs/editor/creation/text/text-creation.e2e.ts',
  'specs/editor/creation/text/text-live-editing.e2e.ts',
  'specs/editor/creation/text/text-properties.bindings.e2e.ts',
  'specs/editor/creation/text/text-properties.capture.e2e.ts',
  'specs/editor/creation/text/text-properties.contexts.e2e.ts',
  'specs/editor/creation/text/text-properties.lifecycle.e2e.ts',
  'specs/editor/creation/text/text-properties.selection.e2e.ts',
  'specs/editor/creation/text/text-properties.session-fresh.e2e.ts',
  'specs/editor/creation/text/text-properties.session-parallel.e2e.ts',
  'specs/editor/creation/text/text-properties.session-reload.e2e.ts',
  'specs/editor/creation/text/text-properties.session-storage.e2e.ts',
  'specs/editor/creation/text/text-properties.transfer.e2e.ts',
  'specs/editor/creation/text/text-properties.values.e2e.ts',
] as const;

export const FRAME_SPEC = 'specs/editor/creation/create-frame.e2e.ts';
export const HELD_FRAME_CAPTURE_SPEC =
  'specs/editor/creation/frame-held-capture.e2e.ts';

export const COMPONENT_OVERRIDE_SPECS = [
  'specs/editor/components/instance-property-overrides/instance-descendant-editing.e2e.ts',
  'specs/editor/components/instance-property-overrides/instance-entry-guard.e2e.ts',
  'specs/editor/components/instance-property-overrides/instance-property-overrides.collections.e2e.ts',
  'specs/editor/components/instance-property-overrides/instance-property-overrides.lifecycle.e2e.ts',
  'specs/editor/components/instance-property-overrides/instance-property-overrides.presence.e2e.ts',
  'specs/editor/components/instance-property-overrides/instance-property-overrides.propagation.e2e.ts',
  'specs/editor/components/instance-property-overrides/instance-property-overrides.rendering.e2e.ts',
] as const;

export const NATIVE_GATES = [
  'specs/editor/creation/native-pointer.delivery.gate.e2e.ts',
  'specs/editor/creation/native-pointer.gate.e2e.ts',
] as const;

export const OPTION_DRAG_DUPLICATION_SPEC =
  'specs/editor/transforms/option-drag-duplication.e2e.ts';

export const TRANSFORM_SPECS = [
  OPTION_DRAG_DUPLICATION_SPEC,
  'specs/editor/transforms/selection-transforms.e2e.ts',
] as const;

export const AUTO_LAYOUT_SPECS = [
  'specs/editor/auto-layout/auto-layout.conformance.e2e.ts',
] as const;

export const TOKENS_SPECS = [
  'specs/editor/tokens/tokens.apply-defaults.e2e.ts',
  'specs/editor/tokens/tokens.authoring.e2e.ts',
  'specs/editor/tokens/tokens.apply-targets.e2e.ts',
  'specs/editor/tokens/tokens.cascade.e2e.ts',
  'specs/editor/tokens/tokens.edges.e2e.ts',
  'specs/editor/tokens/tokens.inspector.e2e.ts',
  'specs/editor/tokens/tokens.instance-ownership.e2e.ts',
  'specs/editor/tokens/tokens.persistence.e2e.ts',
  'specs/editor/tokens/tokens.selection.e2e.ts',
  'specs/editor/tokens/tokens.sets.e2e.ts',
  'specs/editor/tokens/tokens.table.e2e.ts',
  'specs/editor/tokens/tokens.type-scope.e2e.ts',
] as const;

export const FILE_SPECS = [
  'specs/editor/file/crystal-round-trip.e2e.ts',
] as const;

export const AUTOCOMPLETE_SPECS = [
  'specs/editor/autocomplete/tab-accepts-ghost.e2e.ts',
] as const;

export const AGENT_SPECS = ['specs/editor/agent/agent-turn.e2e.ts'] as const;

export const RENDERER_SPECS = [
  'specs/renderer/candidate-render.exact-png.e2e.ts',
] as const;

export const AUTH_SPECS = [
  'specs/auth/session-survives-reset.e2e.ts',
  'specs/auth/sign-up-journey.e2e.ts',
] as const;

export const ORDINARY_PRODUCT_SPECS = [
  ...ORDINARY_CREATION_SPECS,
  ...AUTO_LAYOUT_SPECS,
  ...COMPONENT_OVERRIDE_SPECS,
  ...TRANSFORM_SPECS,
  ...TOKENS_SPECS,
  ...FILE_SPECS,
  ...AUTOCOMPLETE_SPECS,
  ...AGENT_SPECS,
].toSorted();

export const TEAMS_SPECS = [
  'specs/teams/guest-file-access.e2e.ts',
  'specs/teams/live-collaboration.e2e.ts',
  'specs/teams/live-collaboration-tools.e2e.ts',
  'specs/teams/live-collaboration-text.e2e.ts',
  'specs/teams/live-collaboration-tokens.e2e.ts',
  'specs/teams/live-collaboration-native.e2e.ts',
  'specs/teams/membership-journey.e2e.ts',
  'specs/teams/native-links.e2e.ts',
  'specs/teams/pending-origins.e2e.ts',
  'specs/teams/private-projects.e2e.ts',
  'specs/teams/provider-login.e2e.ts',
  'specs/teams/transfer-and-revoke.e2e.ts',
  'specs/teams/trash-recovery.e2e.ts',
] as const;
export const WEB_PRODUCT_SPECS = ORDINARY_PRODUCT_SPECS;

export const DISTRIBUTION_SPECS = [
  'specs/product-access/full-and-local.e2e.ts',
] as const;
export const ALL_PRODUCT_SPECS = [
  ...DISTRIBUTION_SPECS,
  ...TEAMS_SPECS,
  ...ORDINARY_PRODUCT_SPECS,
  ...NATIVE_GATES,
  ...RENDERER_SPECS,
  ...AUTH_SPECS,
].toSorted();
