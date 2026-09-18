# Jev for predicting the next canvas change

Observed: **2026-09-17**. Public-source research only; no authenticated API calls, paid evaluations, or workspace data were sent to TypeSafe. This note records provider behavior and an evaluation proposal, not a committed product design. Source pages and SDK `main` can change after this date.

## Assessment

Jev is a plausible **selector for complete, locally constructed canvas-change candidates**. Its interface evaluates supplied state using bounded answer spaces. It does not generate text, arbitrary JSON edits, coordinates, or a new sequence of operations. The user-confirmed scope is predicting the next canvas change; text autocomplete would need a separate candidate generator. [Introduction](https://docs.typesafe.ai/introduction)

The important feasibility question is whether candidate construction already contains a useful next change. A perfect selector cannot recover an absent candidate. Start by measuring that coverage independently of Jev. Then compare Jev's selection against a deterministic ranking of the same candidates. These are research recommendations, not verified capabilities of Jev on design-editor tasks.

## Verified interface

The HTTP endpoint is `POST https://api.typesafe.ai/v1/systemone`, with `Authorization: Bearer <API_KEY>` and JSON content type. Requests contain `state`, `model`, and a named `questions` map. Responses contain `model`, matching `answers`, and `usage.input_tokens` / `usage.output_tokens`. Question IDs are response-routing keys, not model-visible instructions. [API reference](https://docs.typesafe.ai/api)

| Primitive | Answer                                           | Appropriate canvas use                                |
| --------- | ------------------------------------------------ | ----------------------------------------------------- |
| `choice`  | `choice`, `probabilities`, `confidence`          | Choose a candidate ID or explicit `none`              |
| `noul`    | `noul`, a number from 0 to 1                     | Judge whether a specifically described candidate fits |
| `score`   | `score`, `legend`, `probabilities`, `confidence` | Assess an explicitly defined semantic rubric          |

These are the three current primitives. A Noul has no separate confidence. A Score is a probability-weighted position on ordered levels, not an exact measurement. [Primitives](https://docs.typesafe.ai/primitives)

Choice selects the highest-probability option and supplies probabilities for every option, summing to one. Both option names and descriptions reach the model. Sort this distribution to obtain a ranking within that candidate set. Use descriptions that distinguish actual changes, and include `none` when the proposed changes may all be unsuitable. [Choice](https://docs.typesafe.ai/primitives/choice)

`instructions` and criterion descriptions can be strings, JSON objects, arrays, or null. The main API page lists narrower string-only criterion types; the dedicated advanced page and official TypeScript types agree on structured descriptions. For an initial adapter, string instructions and string descriptions avoid that documentation mismatch. [Advanced structure](https://docs.typesafe.ai/primitives/advanced), [SDK types](https://github.com/typesafe-ai/typesafe-sdk-js/blob/main/src/types.ts)

### Representative request and response

The following is an **illustrative, unexecuted** request using the documented wire shape. Candidate labels and state are synthetic; no operation implementation is implied.

```json
{
  "model": "jev-1.13.0",
  "state": {
    "recent_change": "The user duplicated a card into a horizontal row.",
    "selection": "The new card",
    "facts": ["The new card has a different gap from its siblings."]
  },
  "questions": {
    "next_change": {
      "type": "choice",
      "instructions": "Which supplied change best continues the recent edit? Choose none when the evidence is insufficient.",
      "criteria": {
        "candidate_a": "Move the new card to match the row's existing spacing.",
        "candidate_b": "Match the new card's width to its siblings.",
        "none": "No supplied change is clearly warranted."
      }
    }
  }
}
```

An illustrative response below shows fields, **not measured predictions or token counts**. The confidence number is invented solely to show its location, not calculated from the displayed probabilities; the provider does not document its exact formula on the confidence page.

```json
{
  "model": "jev-1.13.0",
  "answers": {
    "next_change": {
      "type": "choice",
      "choice": "candidate_a",
      "probabilities": { "candidate_a": 0.8, "candidate_b": 0.1, "none": 0.1 },
      "confidence": 0.7
    }
  },
  "usage": { "input_tokens": 500, "output_tokens": 50 }
}
```

The fields above follow the [API response schema](https://docs.typesafe.ai/api). Production consumption should validate the response and look up a returned candidate ID in the exact request's local candidate table.

### SDK, credentials, transport

The official package is `@typesafe-ai/sdk` (Node.js 20+), with ESM/CommonJS and TypeScript declarations. Its entry point is `TypeSafeClient`; `client.systemOne(request, options)` infers answer types from the question definitions. Builders are `choice`, `noul`, and `score`. [JavaScript SDK](https://docs.typesafe.ai/sdk/javascript)

The official JavaScript environment conventions are `TYPESAFE_API_KEY`, `TYPESAFE_BASE_URL`, `TYPESAFE_DEFAULT_MODEL`, and `TYPESAFE_LOG_LEVEL`. Explicit constructor values win over environment values. The default endpoint is `https://api.typesafe.ai`; default model is `jev-latest`; default logging is `warn`. These are SDK conventions, not a requirement to expose any client environment variables. [SDK environment source](https://github.com/typesafe-ai/typesafe-sdk-js/blob/main/src/env.ts), [SDK client](https://github.com/typesafe-ai/typesafe-sdk-js/blob/main/src/client.ts)

Keys come from the TypeSafe console dashboard. The SDK refuses browser execution by default because a browser would expose the provider key. Therefore a browser or distributed desktop client should reach a trusted backend that holds the key. This is a deployment recommendation consistent with the SDK guard. [Quick start](https://docs.typesafe.ai/introduction/quickstart), [SDK client](https://github.com/typesafe-ai/typesafe-sdk-js/blob/main/src/client.ts)

`RequestOptions` includes `signal: AbortSignal`, `timeout` in milliseconds, and per-call `retry` overrides. Timeout is **per attempt**, with no total retry budget. The client observes caller cancellation during the fetch and retry waits and surfaces `APIUserAbortError`; it does not retry a caller abort. Transport cancellation is not a published guarantee that inference stops or is unbilled. [Request types](https://github.com/typesafe-ai/typesafe-sdk-js/blob/main/src/types.ts), [Client implementation](https://github.com/typesafe-ai/typesafe-sdk-js/blob/main/src/client.ts)

Defaults are 10,000 ms per attempt, two additional retries, initial 500 ms exponential backoff capped at 5,000 ms, and jitter. Retryable failures include connection errors, timeouts, HTTP 408/429/5xx. Server retry headers can introduce waits up to 60 seconds. These defaults are inappropriate for an ephemeral next-edit preview: start with `retry: { maxRetries: 0 }`, enforce an end-to-end deadline, abort superseded work, and discard late responses using the originating document/revision/selection identity. Exact deadlines require measurement. [Retry source](https://github.com/typesafe-ai/typesafe-sdk-js/blob/main/src/retry.ts)

## Limits, batching, and model availability

| Item                 | Observed documentation                                                |
| -------------------- | --------------------------------------------------------------------- |
| Current model        | `jev-1.13.0`                                                          |
| Aliases              | `jev-latest` and `jev-preview` both currently resolve to `jev-1.13.0` |
| Input price          | $0.042 per million tokens; $42 per billion                            |
| Output price         | Free                                                                  |
| Published throughput | 250,000 tokens/second and 1,200 requests/minute; explicitly dynamic   |

The response reports the versioned model used. Version IDs can be accepted even when absent from `GET /v1/models`, which currently lists aliases. Pin a version after tuning thresholds and evaluate upgrades deliberately. Higher limits require a custom arrangement. [Models](https://docs.typesafe.ai/models)

A Choice supports up to **255 options**, including a `none` option if present. Questions against the same state run independently in parallel; one answer is not input to another. Batch independent questions, but a decision that changes the next question's state or options requires a second request. [Choice](https://docs.typesafe.ai/primitives/choice), [Primitives](https://docs.typesafe.ai/primitives)

There is a documentation inconsistency about context:

- The generic primitives page describes approximately **32,000 tokens total**, with no separate numeric question-count cap.
- The model-specific Jev 1.13 limitations page, reviewed **2026-09-16**, specifies **64k tokens for state plus all questions**, and **32k for state plus the longest question**.

Use the model-specific limits as the more precise statement, while retaining a conservative smaller application budget and confirming boundary behavior before relying on the 64k allowance. Neither reading justifies sending entire large canvases. [Primitives](https://docs.typesafe.ai/primitives), [Jev 1.13 limitations](https://docs.typesafe.ai/model-jaggedness/jev-1.13.md)

The launch announcement describes **early access**, with developers admitted from a waitlist. Access for this project, region-specific hosting, contractual availability/SLA, and account-specific limits were not verified. No explicit supported human-language matrix or per-language calibration guarantee was found in the inspected official documentation; do not assume equivalent English/Polish performance. SDK support for JavaScript and Python says nothing about natural-language quality. [Launch announcement](https://typesafe.ai/blog/introducing-system-one-models-and-jev), [SDKs](https://docs.typesafe.ai/sdk)

## What the probabilities do and do not mean

Provider `confidence` summarizes the shape of the answer distribution; it is distinct from the winning probability. The documentation does not give its exact formula or make one universal threshold appropriate for every application. A confidence of 0.9 must not be presented to a user as a verified 90% chance they want this edit. Tune against the intended outcomes. [Confidence](https://docs.typesafe.ai/confidence)

For selection, a Choice gives **relative preference among supplied alternatives**. As an inference from normalization, adding/removing alternatives changes the competition; probabilities from separate disjoint Choice calls are not a justified global ranking. The official skill-suggestion example uses a Choice for ranking and separate Noul judgments to decide whether anything should be suggested, then can reject the shortlist. [Skill suggestion](https://docs.typesafe.ai/cookbooks/skill_suggestion)

The official reranking cookbook instead scores each query/candidate pair with a Noul and sorts those values. This supplies an alternative experiment when independent candidate fit matters more than one mutually exclusive decision. Such scores still require domain validation. [Reranking](https://docs.typesafe.ai/cookbooks/rerank_typesafe)

Selecting a function name and closed-set arguments is explicitly demonstrated. Free text, arbitrary numbers, and dates are not generated by that function-calling dispatcher; unsupported arguments retain function defaults. For canvas changes, construct complete executable candidates locally rather than independently predicting coupled coordinates, node IDs, and operation parameters. [Function calling](https://docs.typesafe.ai/cookbooks/function_calling)

## Model limitations relevant to design tools

Jev accepts textual/JSON state, **not images, audio, or video**. It cannot inspect a canvas screenshot through this API. A semantic scene summary must carry the relevant evidence. [State](https://docs.typesafe.ai/concepts/state)

The Jev 1.13 limitations page specifically warns about numeric precision, counting, date comparisons, indirection, literal interpretation, adversarial content, contradictory criteria, and irrelevant context. It notes that RGB/hex color comparisons are unreliable and English color names work better. It also cautions against interpreting Score interpolation as precise numerical estimation. Compute geometry, counts, distances, color differences, validity, and target values in ordinary code; use Jev for the narrow semantic choice. [Jev 1.13 limitations](https://docs.typesafe.ai/model-jaggedness/jev-1.13.md)

Typed answer spaces do not make a chosen edit correct or wanted. The provider's advertised zero hallucinations refers to guaranteed schema matching, not an empirical zero semantic-error rate. [Launch announcement](https://typesafe.ai/blog/introducing-system-one-models-and-jev)

## Latency and cost: claims versus evidence

TypeSafe advertises **70–500 ms end-to-end response time**, and says published evaluations generally originate from West Coast laptops near its current service location. Its 193.6× faster / 444.6× cheaper workflow comparisons are explicitly described as near the high end of expected gains. The evaluation reference is an average of frontier-model predictions, not ground-truth judgments of canvas usefulness. Those comparisons do not establish latency or quality for a European user through an application backend. [Launch announcement](https://typesafe.ai/blog/introducing-system-one-models-and-jev)

**Measurements performed here: none.** There is no verified p50/p95/p99, throughput, calibration curve, or next-canvas-change accuracy for this application. Documentation retrieval times are not API inference measurements. Published cookbook examples are provider measurements, sometimes cached and using earlier model versions; they are not independent replications. [Skill suggestion run notes](https://docs.typesafe.ai/cookbooks/skill_suggestion)

At the published input price, estimated inference cost is:

`requests × billed input tokens per request × $0.042 / 1,000,000`

| Workload assumption                           | Estimated inference cost |
| --------------------------------------------- | -----------------------: |
| One 2,000-token request                       |                $0.000084 |
| 1,000 such requests                           |                   $0.084 |
| 100,000 such requests                         |                    $8.40 |
| One 8,000-token request                       |                $0.000336 |
| 1,000 8,000-token requests                    |                   $0.336 |
| 2,000-token requests at 1/second for an hour  |                  $0.3024 |
| 2,000-token requests at 10/second for an hour |                   $3.024 |

These are arithmetic estimates, excluding application infrastructure, taxes, retries, and any future pricing changes; they do not predict tokenization. Record actual `usage.input_tokens`, including state/questions/criteria, instead of estimating cost from scene text alone. [Models pricing](https://docs.typesafe.ai/models)

One request/second across 100 simultaneously active users is 6,000 requests/minute, exceeding the currently published 1,200 limit even though its 200,000 input tokens/second is below 250,000. Event coalescing and a shared throughput budget matter more than the small unit price. This is arithmetic from the same published limits, not a capacity test.

## Proposed evaluation before an implementation decision

The following is an evaluation proposal, not work performed:

1. **Candidate coverage first.** Build a consented or synthetic corpus of editing checkpoints. Include a recorded next action, designer-rated acceptable alternatives, and deliberate no-suggestion cases. Measure whether a useful candidate exists before measuring ranking. Separate unsupported operation families from ranking errors.
2. **Avoid leakage.** Snapshot only the state available before the next change. Split by document/session and preferably designer; do not tune and test on adjacent checkpoints from the same editing sequence. Report ambiguous examples separately because several edits can be valid.
3. **Compare identical candidate sets.** Evaluate deterministic ranking, one Choice including `none`, and Choice plus independent candidate-fit Noul judgments. Pin model, prompts, candidate generation, and context format. Ablate history, semantic labels, candidate count, and irrelevant context. Include English, Polish, and mixed-language node names if relevant.
4. **Measure the actual outcome.** Report candidate recall, top-1/top-3 usefulness, unnecessary-suggestion rate, useful-suggestion coverage after abstention, and human acceptance/rejection. In a later opt-in preview trial, track immediate undo and correction effort alongside acceptance. Acceptance alone can reward intrusive or misleading suggestions.
5. **Calibrate on held-out data.** Compare predicted probabilities with observed labeled outcomes using reliability bins, Brier score, and precision-versus-coverage curves; use session-level resampling for uncertainty. Pick thresholds on validation data, evaluate once on held-out sessions. Report the denominator and confidence intervals rather than certifying a threshold from a tiny sample.
6. **Measure the full latency path.** Collect request start through usable preview at realistic backend/user locations, including cold connections, payload construction, network time, inference, validation, and rendering. Report p50/p95/p99, timeout/429/529 rates, superseded responses, and cost per useful suggestion. Start with 2k/8k contexts and 5/20/100 candidates, plus controlled concurrent-user load within agreed limits.
7. **Exercise cancellation and correctness locally.** Mock late/malformed responses, cancellation races, document switches, changed selection, undo, missing/deleted candidates, and provider failure. Applying a suggestion must revalidate that the locally stored candidate is still valid. A model response should never create arbitrary operations or substitute its own parameters.

A reasonable go/no-go criterion is a measurable improvement over deterministic ranking at a chosen unnecessary-suggestion rate, with acceptable preview latency and cost. Exact thresholds are a product decision to set before the experiment, not a property supplied by Jev's marketing.

## Research gaps

Resolve account access, SDK/package version pin, actual regional latency, supported-language behavior, confidence calibration on canvas tasks, and token-limit boundary behavior before treating this as production-ready. Clarify the provider's current data handling terms before sending real user documents. Public API schema and source inspection establish integration feasibility; they do not establish next-edit prediction quality.
