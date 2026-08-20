/**
 * A namespaced clone of core's `no-restricted-syntax`, so that two guards can
 * both restrict syntax in one package without one of them erasing the other.
 *
 * Flat config REPLACES a rule's options rather than merging them. Core's
 * `no-restricted-syntax` takes its whole restriction list as options, so two
 * config blocks that both write that one rule id and both match a file do not
 * add up: the later block wins outright and the earlier guard is switched off
 * for that file, silently, with no warning from ESLint and nothing to read in
 * the config that says so.
 *
 * That is not hypothetical. `transform-guard` and `prototype-chain-guard` both
 * wrote `no-restricted-syntax`, and `packages/client/product` was about to
 * compose both — which would have turned off the canonical-transform rule, the
 * one thing standing between this repo and a second hand-rolled node-transform
 * converter that agrees on every rectangle and silently disagrees on a sheared
 * node. A guard disabled by a config merge is exactly the failure the guards
 * exist to prevent, arriving one level up.
 *
 * The fix is that no guard writes a shared rule id at all. Each takes its own
 * NAMESPACE and gets its own rule — `canonical-transform/restricted-syntax`,
 * `prototype-chain/restricted-syntax` — so two guards can never be the same key
 * in the same object and the merge has nothing to collapse. The alternative
 * considered was merging the two restriction lists into one block; it was
 * rejected because the two guards have different FILE lists (the transform rule
 * covers one accessibility mirror, the prototype rule covers a wire-facing
 * feature), and a merged block would either apply both rules to the union of
 * the two lists or force the package to keep one list for two questions.
 *
 * The rule body is written here rather than borrowed from core because core's
 * rule object is reachable only through `eslint/use-at-your-own-risk`, and a
 * guard that this repo's builds depend on should not be pinned to an API whose
 * name says not to depend on it. ESLint accepts an esquery selector as a
 * visitor key in any rule, which is all core's implementation does with one.
 */

/**
 * The rule every namespace gets a copy of: report each matched node with the
 * message its restriction carries.
 *
 * The listeners are assembled through a `Map` and handed over with
 * `Object.fromEntries`, which is this repo's own remedy for the defect the
 * sibling guard exists to catch. A selector is authored here rather than taken
 * off a wire, so nothing hostile can reach it — but a guard that indexes a
 * plain object by a computed key while telling everyone else not to is an
 * argument nobody has to take seriously.
 */
const RESTRICTED_SYNTAX_RULE = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Report a node matching one of this guard's selectors, under this guard's own rule id.",
    },
    schema: {
      type: "array",
      items: {
        type: "object",
        properties: {
          selector: { type: "string" },
          message: { type: "string" },
        },
        required: ["selector", "message"],
        additionalProperties: false,
      },
    },
  },
  create(context) {
    /** @type {Map<string, string[]>} */
    const messagesBySelector = new Map();
    for (const { selector, message } of context.options) {
      const messages = messagesBySelector.get(selector);
      if (messages === undefined) messagesBySelector.set(selector, [message]);
      else messages.push(message);
    }

    return Object.fromEntries(
      [...messagesBySelector].map(([selector, messages]) => [
        selector,
        /** @param {import("estree").Node} node */
        (node) => {
          for (const message of messages) context.report({ node, message });
        },
      ]),
    );
  },
};

/**
 * One plugin object per namespace, minted once.
 *
 * ESLint refuses to redefine a plugin key with a DIFFERENT object, so a guard
 * called twice in one config — two file lists, one rule — would throw if this
 * built a fresh object each time. Sharing the object makes repeat calls a
 * no-op, which is the behaviour a caller would expect from a function that
 * returns config.
 *
 * @type {Map<string, { meta: { name: string }, rules: Record<string, unknown> }>}
 */
const pluginByNamespace = new Map();

/**
 * @param {string} namespace
 */
function pluginFor(namespace) {
  const existing = pluginByNamespace.get(namespace);
  if (existing !== undefined) return existing;

  const plugin = {
    meta: { name: namespace },
    rules: { "restricted-syntax": RESTRICTED_SYNTAX_RULE },
  };
  pluginByNamespace.set(namespace, plugin);
  return plugin;
}

/**
 * The `plugins` and `rules` halves of a flat-config block that restricts
 * `restrictions` under `namespace`'s own rule id.
 *
 * Returned as the two halves rather than as a whole block because a guard may
 * have other rules to state alongside them — `transform-guard` also writes
 * `no-restricted-properties` — and merging two `rules` objects at the call site
 * is clearer than a merge helper here.
 *
 * @param {string} namespace a plugin name unique to one guard, e.g. `prototype-chain`
 * @param {{ selector: string, message: string }[]} restrictions
 * @returns {{ plugins: Record<string, unknown>, rules: Record<string, unknown> }}
 */
export function restrictedSyntaxUnder(namespace, restrictions) {
  return {
    plugins: { [namespace]: pluginFor(namespace) },
    rules: { [`${namespace}/restricted-syntax`]: ["error", ...restrictions] },
  };
}

/**
 * The rule id `namespace` restricts syntax under.
 *
 * Published so a test can name the rule it expects a report from, rather than
 * rebuilding the string beside the assertion and proving only that two copies
 * of one convention agree.
 *
 * @param {string} namespace
 */
export function restrictedSyntaxRuleId(namespace) {
  return `${namespace}/restricted-syntax`;
}
