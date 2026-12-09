export type SceneSchemaIssue =
  | {
      readonly kind: 'InvalidPresenceMarker';
      readonly component: 'constraints';
      readonly value: unknown;
    }
  | {
      readonly kind: 'InvalidComponentFields';
      readonly component: 'constraints';
      readonly fields: readonly ('horizontal' | 'vertical')[];
    }
  | {
      readonly kind: 'InvalidComponentFields';
      readonly component: 'radialShape';
      readonly fields: readonly ('pointCount' | 'innerRatio')[];
    }
  | {
      readonly kind: 'InvalidComponentFields';
      readonly component: 'transform';
      readonly fields: readonly ('rotation' | 'skew')[];
    }
  | {
      readonly kind: 'InvalidStrokeWeight';
      readonly component: 'strokes';
      readonly value: unknown;
    }
  | {
      readonly kind: 'InvalidCornerRadius';
      readonly component: 'cornerRadius';
      readonly value: unknown;
    };

/** A canonical scene component could not be decoded without guessing or backfilling data. */
export class SceneSchemaError extends Error {
  readonly code = 'InvalidSceneSchema' as const;
  readonly issue: SceneSchemaIssue;

  constructor(issue: SceneSchemaIssue) {
    super(
      `Invalid canonical scene ${issue.component} component: ${issue.kind}`,
    );
    this.name = 'SceneSchemaError';
    this.issue = Object.freeze(issue);
  }
}
