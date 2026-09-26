import { describe, expect, it } from 'vitest';
import {
  CanvasAutocompleteCompleteRequestSchema,
  CanvasAutocompleteCompleteResponseSchema,
  CanvasAutocompleteReportRequestSchema,
  CanvasAutocompleteRequestSchema,
  CanvasAutocompleteLegacyDecisionSchema,
  MAX_COMPLETE_REQUEST_BYTES,
  canvasAutocompleteContract,
} from './contract';

const validRequest = {
  workspaceId: 'workspace-1',
  requestId: 'request-1',
  context: 'The user set two sibling cards to the same width.',
  candidates: [
    { id: 'continue_width', description: 'Set card C width from 120 to 160.' },
  ],
};

describe('canvas autocomplete selector contract', () => {
  it('publishes a select procedure and accepts the bounded request shape', () => {
    expect(canvasAutocompleteContract).toHaveProperty('select');
    expect(CanvasAutocompleteRequestSchema.parse(validRequest)).toEqual(
      validRequest,
    );
  });

  it('rejects duplicate and reserved candidate IDs', () => {
    expect(
      CanvasAutocompleteRequestSchema.safeParse({
        ...validRequest,
        candidates: [
          { id: 'repeat', description: 'First operation.' },
          { id: 'repeat', description: 'Second operation.' },
        ],
      }).success,
    ).toBe(false);
    expect(
      CanvasAutocompleteRequestSchema.safeParse({
        ...validRequest,
        candidates: [
          { id: 'none', description: 'Reserved provider abstention.' },
        ],
      }).success,
    ).toBe(false);
  });

  it('rejects invalid candidate IDs and candidate-count violations', () => {
    expect(
      CanvasAutocompleteRequestSchema.safeParse({
        ...validRequest,
        candidates: [],
      }).success,
    ).toBe(false);
    expect(
      CanvasAutocompleteRequestSchema.safeParse({
        ...validRequest,
        candidates: Array.from({ length: 13 }, (_, index) => ({
          id: `candidate_${index}`,
          description: 'A bounded candidate.',
        })),
      }).success,
    ).toBe(false);
    expect(
      CanvasAutocompleteRequestSchema.safeParse({
        ...validRequest,
        candidates: [{ id: 'not valid', description: 'Contains whitespace.' }],
      }).success,
    ).toBe(false);
  });

  it('rejects requests above the 24 KiB UTF-8 wire budget', () => {
    const oversized = {
      workspaceId: 'ł'.repeat(6_000),
      requestId: 'request-1',
      context: 'x'.repeat(12_000),
      candidates: Array.from({ length: 6 }, (_, index) => ({
        id: `candidate_${index}`,
        description: 'y'.repeat(2_000),
      })),
    };

    expect(
      new TextEncoder().encode(JSON.stringify(oversized)).byteLength,
    ).toBeGreaterThan(24 * 1024);
    expect(CanvasAutocompleteRequestSchema.safeParse(oversized).success).toBe(
      false,
    );
  });
});

const compositionRequest = {
  ...validRequest,
  candidates: [],
  context: 'x'.repeat(40_000),
  composition: {
    questions: [
      {
        id: 'card_fill',
        targetId: 'card-c',
        operation: 'Set fill',
        options: [{ id: 'source_a', description: 'Copy source A fill: blue.' }],
      },
    ],
  },
};

it('accepts a composition with no precomputed candidates and a larger context', () => {
  expect(CanvasAutocompleteRequestSchema.parse(compositionRequest)).toEqual(
    compositionRequest,
  );
  expect(
    CanvasAutocompleteRequestSchema.safeParse({
      ...validRequest,
      context: 'x'.repeat(12_001),
    }).success,
  ).toBe(false);
});

it('bounds composition heads and options and rejects ambiguous IDs', () => {
  const question = compositionRequest.composition.questions[0]!;
  const invalidQuestions = [
    [],
    [question, question],
    [{ ...question, id: 'none' }],
    [{ ...question, id: 'unsafe:id' }],
    [{ ...question, id: 'x'.repeat(81) }],
    [{ ...question, targetId: '' }],
    [{ ...question, targetId: 'x'.repeat(201) }],
    [{ ...question, operation: 'x'.repeat(301) }],
    [{ ...question, options: [] }],
    [{ ...question, options: [question.options[0], question.options[0]] }],
    [{ ...question, options: [{ id: 'none', description: 'Reserved' }] }],
    [{ ...question, options: [{ id: 'not safe', description: 'Unsafe' }] }],
    [{ ...question, options: [{ id: 'valid', description: 'x'.repeat(601) }] }],
    [
      {
        ...question,
        options: Array.from({ length: 97 }, (_, i) => ({
          id: `option_${i}`,
          description: 'Valid',
        })),
      },
    ],
    Array.from({ length: 65 }, (_, i) => ({ ...question, id: `head_${i}` })),
  ];
  for (const questions of invalidQuestions) {
    expect(
      CanvasAutocompleteRequestSchema.safeParse({
        ...compositionRequest,
        composition: { questions },
      }).success,
    ).toBe(false);
  }
  expect(
    CanvasAutocompleteRequestSchema.safeParse({
      ...compositionRequest,
      composition: {
        questions: [{ ...question, targetId: 'imported:card:1' }],
      },
    }).success,
  ).toBe(true);
});

it('enforces the 96 KiB composition budget in UTF-8 bytes', () => {
  const atBudget = { ...compositionRequest, workspaceId: '' };
  const overhead = new TextEncoder().encode(
    JSON.stringify(atBudget),
  ).byteLength;
  atBudget.workspaceId = 'x'.repeat(96 * 1024 - overhead);
  expect(CanvasAutocompleteRequestSchema.safeParse(atBudget).success).toBe(
    true,
  );
  expect(
    CanvasAutocompleteRequestSchema.safeParse({
      ...atBudget,
      workspaceId: `${atBudget.workspaceId}ł`,
    }).success,
  ).toBe(false);
  expect(
    CanvasAutocompleteRequestSchema.safeParse({
      ...compositionRequest,
      context: 'x'.repeat(40_001),
    }).success,
  ).toBe(false);
});

it('requires complete bounded JSON when exact change evidence is provided', () => {
  const question = compositionRequest.composition.questions[0]!;
  const withEvidence = (exactChange: string) => ({
    ...compositionRequest,
    composition: {
      questions: [
        { ...question, options: [{ ...question.options[0], exactChange }] },
      ],
    },
  });
  expect(
    CanvasAutocompleteRequestSchema.safeParse(
      withEvidence(
        JSON.stringify({ before: [], after: [{ shadow: 'complete' }] }),
      ),
    ).success,
  ).toBe(true);
  for (const invalid of [
    '{"after":',
    'null',
    '[]',
    JSON.stringify({ after: 'x'.repeat(32_000) }),
  ])
    expect(
      CanvasAutocompleteRequestSchema.safeParse(withEvidence(invalid)).success,
    ).toBe(false);
});

it('accepts complete composition choices including none and rejects invalid probabilities', () => {
  const choice = {
    questionId: 'fill',
    optionId: 'none',
    probability: 0.8,
    suitability: 0.2,
    confidence: 0.7,
    noneProbability: 0.8,
  };
  const decision = {
    kind: 'composed',
    choices: [choice],
    model: 'jev-1.13.0',
    inputTokens: 200,
    elapsedMs: 100,
  };
  expect(CanvasAutocompleteLegacyDecisionSchema.parse(decision)).toEqual(
    decision,
  );
  const { suitability: _legacyScore, ...directChoice } = choice;
  expect(
    CanvasAutocompleteLegacyDecisionSchema.parse({
      ...decision,
      choices: [directChoice],
    }),
  ).toEqual({ ...decision, choices: [directChoice] });
  expect(
    CanvasAutocompleteLegacyDecisionSchema.safeParse({
      ...decision,
      choices: [],
    }).success,
  ).toBe(false);
  for (const key of [
    'probability',
    'suitability',
    'confidence',
    'noneProbability',
  ]) {
    expect(
      CanvasAutocompleteLegacyDecisionSchema.safeParse({
        ...decision,
        choices: [{ ...choice, [key]: 1.01 }],
      }).success,
    ).toBe(false);
  }
});

it('accepts optional uncertain understanding and bounds its roles, hypotheses and scores', () => {
  const understanding = {
    roles: [
      {
        elementId: 'card:c',
        hypotheses: [
          { label: 'other', probability: 0.4 },
          { label: 'unknown', probability: 0.3 },
        ],
      },
    ],
    activity: [{ label: 'complete', probability: 0.6 }],
    roleCache: 'miss',
  };
  const decision = {
    kind: 'composed',
    choices: [
      {
        questionId: 'fill',
        optionId: 'none',
        probability: 1,
        suitability: 0,
        confidence: 1,
        noneProbability: 1,
      },
    ],
    model: 'jev-1.13.0',
    inputTokens: 100,
    elapsedMs: 10,
    understanding,
  };
  expect(CanvasAutocompleteLegacyDecisionSchema.parse(decision)).toEqual(
    decision,
  );
  for (const changed of [
    {
      ...understanding,
      roles: Array.from({ length: 33 }, () => understanding.roles[0]),
    },
    { ...understanding, activity: [{ label: 'unknown', probability: 1.1 }] },
    {
      ...understanding,
      activity: Array.from({ length: 6 }, () => ({
        label: 'unknown',
        probability: 0.1,
      })),
    },
    { ...understanding, roleCache: 'stale' },
  ])
    expect(
      CanvasAutocompleteLegacyDecisionSchema.safeParse({
        ...decision,
        understanding: changed,
      }).success,
    ).toBe(false);
});

const completeRequest = {
  workspaceId: 'workspace-1',
  requestId: 'request-1',
  shape: 'insert' as const,
  prompt:
    '<Crystal version="1">\n  <Page id="p1" name="Home">\n    <Rect id="a" x={0} y={0} w={10} h={10} />\n',
  suffix: '  </Page>\n</Crystal>\n',
  k: 3,
};

describe('canvas autocomplete completion contract', () => {
  it('publishes complete and report next to the legacy select procedure', () => {
    expect(canvasAutocompleteContract).toHaveProperty('complete');
    expect(canvasAutocompleteContract).toHaveProperty('report');
    expect(canvasAutocompleteContract).toHaveProperty('select');
  });

  it('accepts a bounded insert request and rejects a region on it', () => {
    expect(
      CanvasAutocompleteCompleteRequestSchema.parse(completeRequest),
    ).toEqual(completeRequest);
    expect(
      CanvasAutocompleteCompleteRequestSchema.safeParse({
        ...completeRequest,
        region: 'x',
      }).success,
    ).toBe(false);
  });

  it('requires a region for an edit request and caps k at 3 and editHistory at 8', () => {
    const edit = {
      ...completeRequest,
      shape: 'edit' as const,
      suffix: undefined,
      region: '<Rect id="a" x={0} y={0} w={10} h={10} /><|cursor|>',
      editHistory: ['--- a\n+++ b'],
      k: 1,
    };
    expect(CanvasAutocompleteCompleteRequestSchema.parse(edit)).toEqual(edit);
    expect(
      CanvasAutocompleteCompleteRequestSchema.safeParse({
        ...edit,
        region: undefined,
      }).success,
    ).toBe(false);
    expect(
      CanvasAutocompleteCompleteRequestSchema.safeParse({
        ...completeRequest,
        k: 4,
      }).success,
    ).toBe(false);
    expect(
      CanvasAutocompleteCompleteRequestSchema.safeParse({
        ...edit,
        editHistory: Array.from({ length: 9 }, () => 'd'),
      }).success,
    ).toBe(false);
  });

  it('rejects a request whose text exceeds the byte ceiling', () => {
    const big = {
      ...completeRequest,
      prompt: 'x'.repeat(MAX_COMPLETE_REQUEST_BYTES + 1),
    };
    expect(CanvasAutocompleteCompleteRequestSchema.safeParse(big).success).toBe(
      false,
    );
  });

  it('bounds the response to k completions with a closed finish reason', () => {
    const response = {
      completions: [
        {
          text: '<Rect id="b" x={20} y={0} w={10} h={10} />\n',
          finishReason: 'stop',
          latencyMs: 210,
        },
      ],
      timings: { totalMs: 230, providerMs: 210 },
    };
    expect(CanvasAutocompleteCompleteResponseSchema.parse(response)).toEqual(
      response,
    );
    expect(
      CanvasAutocompleteCompleteResponseSchema.safeParse({
        ...response,
        completions: [{ ...response.completions[0], finishReason: 'other' }],
      }).success,
    ).toBe(false);
  });

  it('accepts a decision report and rejects an unknown decision', () => {
    expect(
      CanvasAutocompleteReportRequestSchema.parse({
        workspaceId: 'w',
        requestId: 'r',
        decision: 'accepted',
      }),
    ).toEqual({ workspaceId: 'w', requestId: 'r', decision: 'accepted' });
    expect(
      CanvasAutocompleteReportRequestSchema.safeParse({
        workspaceId: 'w',
        requestId: 'r',
        decision: 'liked',
      }).success,
    ).toBe(false);
  });
});

describe('canvas autocomplete completion contract bounds', () => {
  it('rejects edit history on an insert request', () => {
    const result = CanvasAutocompleteCompleteRequestSchema.safeParse({
      ...completeRequest,
      editHistory: ['--- a\n+++ b'],
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([
      ['editHistory'],
    ]);
  });

  it('bounds the total text even when every field is under the ceiling', () => {
    const prompt = 'x'.repeat(40 * 1024);
    const suffix = 'y'.repeat(30 * 1024);
    const result = CanvasAutocompleteCompleteRequestSchema.safeParse({
      ...completeRequest,
      prompt,
      suffix,
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([[]]);
  });

  it('measures the ceiling in UTF-8 bytes, not characters', () => {
    const atCeiling = 'ł'.repeat(MAX_COMPLETE_REQUEST_BYTES / 2);
    expect(
      CanvasAutocompleteCompleteRequestSchema.safeParse({
        ...completeRequest,
        prompt: atCeiling,
        suffix: undefined,
      }).success,
    ).toBe(true);
    expect(
      CanvasAutocompleteCompleteRequestSchema.safeParse({
        ...completeRequest,
        prompt: `${atCeiling}ł`,
        suffix: undefined,
      }).success,
    ).toBe(false);
  });

  it('accepts a closed rejection reason only on a rejected decision', () => {
    const rejected = {
      workspaceId: 'w',
      requestId: 'r',
      decision: 'rejected' as const,
      rejection: 'forbidden-op' as const,
    };
    expect(CanvasAutocompleteReportRequestSchema.parse(rejected)).toEqual(
      rejected,
    );
    expect(
      CanvasAutocompleteReportRequestSchema.safeParse({
        ...rejected,
        rejection: 'the model drew a cat',
      }).success,
    ).toBe(false);
    const misplaced = CanvasAutocompleteReportRequestSchema.safeParse({
      ...rejected,
      decision: 'accepted',
    });
    expect(misplaced.success).toBe(false);
    expect(misplaced.error?.issues.map((issue) => issue.path)).toEqual([
      ['rejection'],
    ]);
  });
});
