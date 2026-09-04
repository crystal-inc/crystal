# Legal structure review: durable Privacy Policy and Terms

**Documents reviewed:** `privacy-policy-draft.md` and `website-waitlist-terms-draft.md`<br />
**Review date:** 4 September 2026<br />
**Scope:** information architecture and drafting durability for the current Crystal website/waitlist and later accounts, SaaS, payments, AI features, and user content<br />
**Status:** independent product/legal-structure review, not legal advice

## Executive conclusion

The drafts are careful and unusually transparent, but their information architecture treats the waitlist as the product. That will force a rewrite as soon as Crystal launches accounts or a usable application. The durable approach is:

1. Publish a product-wide **Privacy Policy** organized around stable concepts (scope, controllers, data sources/categories, purposes and legal bases, disclosures, transfers, retention, rights), with short processing-context subsections that can be added or removed.
2. Publish product-wide **Terms of Service** whose current service description says that only the website and waitlist are available today. Add self-contained modules for accounts, subscriptions, user content, and AI before those features launch; do not publish fictional processing or commercial terms now.
3. Keep implementation facts in an internal data map/vendor register. The public documents should disclose legally material practices, not configuration flags, database product names, event names, hashes, or internal review cadence.
4. Preserve the two named individuals as the current providers and joint controllers. The Privacy Policy should summarize the essence of their Article 26 arrangement and say that a person may exercise rights against either controller. The Terms should use a neutral collective defined term such as “Providers,” not privacy-role language.
5. Do not claim EU-only storage. The current Cloudflare D1 setup has only a Western Europe location hint, not an EU jurisdiction restriction. Public wording should accurately describe possible international processing and safeguards without narrating the configuration gap.

This structure is durable, but not “write once forever.” Privacy notices must remain accurate as practices change; trying to pre-authorize future AI training, payments, or user-content uses would undermine transparency. GDPR requires concise, intelligible and accurate notice, and regulators expect privacy promises to match practice. See [GDPR Articles 12–14](https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX%3A32016R0679), the [EDPB transparency guidance](https://www.edpb.europa.eu/system/files/2023-09/wp260rev01_en.pdf), and the [FTC privacy and security guidance](https://www.ftc.gov/business-guidance/privacy-security).

## Design principles

### Separate stable rules from feature modules

The stable document spine should survive product growth. Each new data-intensive or contractual feature should be added as a subsection, schedule, or product-specific term rather than changing the meaning of old language.

For privacy, use processing contexts such as “website and analytics,” “waitlist and marketing,” “accounts and product use,” “billing,” “content and AI,” and “support.” Only contexts that actually exist should appear in the published policy. For Terms, a general contract can already cover “Services,” while the “Services currently available” subsection remains narrow and factual.

### Disclose consequences, not internal mechanics

Users need to know what information is processed, why, with whom, where, for how long, and what choices they have. They generally do not need the analytics attribute names, session-hash inputs, D1 creation flags, internal annual-review processes, or the mechanics of a vendor account. Detailed promises create needless drift risk: a harmless implementation change can make the policy inaccurate.

### Avoid speculative consent or licences

Do not insert dormant claims that waitlist data may later be used for AI, product training, personalization, payments, or a general newsletter. Add a specific disclosure and, where necessary, a new consent or contractual term before that use begins. The FTC has specifically warned AI companies against repurposing data through buried or retroactive policy changes; see [FTC, “AI Companies: Uphold Your Privacy and Confidentiality Commitments”](https://www.ftc.gov/policy/advocacy-research/tech-at-ftc/2024/01/ai-companies-uphold-your-privacy-confidentiality-commitments).

## Privacy Policy: proposed information architecture

### Recommended published outline now

1. **About this Policy and its scope**
   - Cover `crystal.design`, the waitlist, communications, and any Crystal service that links to the Policy.
   - Say that feature-specific notices may supplement it and prevail for that feature if they conflict.
   - Give the effective date and “last updated” date.
2. **Who controls personal data and how to contact us**
   - Identify Kamil Moskała and Filip Wnęk, their postal addresses and contact details, and explain that Crystal is not yet incorporated.
   - State the essence of the joint-controller arrangement: they jointly decide the relevant purposes and essential means; a shared contact handles requests; each remains responsible; rights may be exercised against either.
   - Describe a future controller transition only at a high level: users will be notified where required.
3. **Personal data we collect and where it comes from**
   - Data provided directly: waitlist email, communication content, preferences/consent and request records.
   - Data collected from use: device/browser, network/request data, approximate location, pages/referrers/campaign information, interaction/analytics events, and security/error data.
   - Add future subsections only when active: account/profile; service activity; billing/transaction; user content; AI inputs/outputs/feedback; integrations; team/workspace data.
4. **How and why we use personal data**
   - Keep one purpose/data/legal-basis table.
   - Current rows: provide the requested waitlist/launch communication; optional marketing; operate, secure and troubleshoot; measure and improve; respond to requests; comply with law and handle claims.
   - Later add narrowly drafted rows for account/service delivery, billing, collaboration, fraud, user-content hosting, and each distinct AI use.
5. **How we disclose personal data**
   - Use durable recipient categories: hosting/security, analytics, communications, payment providers, professional advisers, authorities, corporate transactions.
   - Name Cloudflare and Umami where useful to meaningful transparency, ideally in a short current-provider list or linked subprocessor page. Do not name an email provider until selected.
   - Preserve “no sale” and “no cross-context behavioural advertising” only while factually true.
6. **International data transfers**
   - State that providers may process internationally and describe applicable transfer mechanisms at category level (adequacy, Standard Contractual Clauses, and supplementary measures where required).
   - Do not state or imply that D1 is restricted to the EU.
7. **Retention**
   - Give a compact table of periods or objective criteria by data context.
   - Keep the waitlist criterion, marketing-until-withdrawal, minimal suppression record, short operational logs, and legal-claims override, but replace internal review routines and vendor-default retention with approved user-facing periods/criteria.
8. **Your choices and privacy rights**
   - Start with universal choices: unsubscribe/withdraw, update details, contact channel.
   - Add an EEA/UK-style rights subsection (as applicable) and identify the right to complain, including to Poland's President of the Personal Data Protection Office (UODO), while allowing complaint to the competent authority in the person's country. UODO confirms the complaint route on its [official complaint page](https://uodo.gov.pl/en/681/1404).
   - Add a US subsection limited to laws that apply. Keep CalOPPA tracking disclosure; do not imply Crystal is currently subject to every comprehensive state privacy statute.
9. **Analytics and similar technologies**
   - State the user-relevant facts: cookie-free analytics, types of data, purpose, provider, lack of cross-site advertising use, and available signal/choice behavior that is verified and intentionally supported.
   - Keep this short or link a separate cookie/technology notice if the stack becomes complex.
10. **Security**
    - Retain a short, non-exhaustive statement about proportionate technical and organizational safeguards and no absolute guarantee.
11. **Children**
    - Retain the 16+ positioning and contact/removal route.
    - Do not describe 16 as the U.S. COPPA threshold. COPPA concerns services directed to under-13s or operators with actual knowledge of under-13 collection; see the [FTC COPPA rule page](https://www.ftc.gov/legal-library/browse/rules/childrens-online-privacy-protection-rule-coppa). The 16+ minimum is a product eligibility decision and also avoids needing a parental-consent flow under GDPR Article 8 where consent is the basis for an online service offered directly to a child.
12. **Changes to this Policy**
    - Preserve the commitment to additional notice or consent before materially expanded uses of previously collected data where required.
13. **Contact**
    - One shared privacy email, both controllers, and a reference to their addresses above; avoid duplicating every detail.

### Joint-controller correction

Current Section 1 is directionally sound but incomplete as an Article 26 presentation. GDPR Article 26 requires joint controllers to allocate compliance responsibilities transparently, make the essence of the arrangement available, and preserve the person's ability to exercise rights against each controller. The [EDPB joint-controller guidelines](https://www.edpb.europa.eu/documents/guideline/guidelines-072020-on-the-concepts-controller-and-processor-in-the-gdpr_en) emphasize that the role is factual and processing-specific.

Keep the named individuals, postal addresses, shared privacy contact, and “may contact either” concept. Generalize the operational list (“security, vendor management, communications and incident handling”) into a short statement of the arrangement's essence. The actual Article 26 arrangement should exist separately as an internal signed record; the public policy is not a substitute for it.

### Specific recommendations on the current Privacy Policy

| Current text/topic                                                                                 | Recommendation                                                                                                                       | Reason                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Opening limited to visiting, waitlist, updates, contact                                            | **Generalize** to all Crystal services that link to the Policy, then list the currently active contexts                              | Prevents a new top-level scope rewrite at product launch while staying truthful now                                                                                                                                                                                                                                                                                                                                                                                                                       |
| “This is one global policy. Sections 11 and 12…”                                                   | **Keep the global-policy idea; cut section-number references**                                                                       | Section numbers are brittle; use descriptive links/headings                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Two individuals, addresses, emails, shared contact, no company                                     | **Keep**                                                                                                                             | Identifies the actual controllers/providers; GDPR Article 13 requires controller identity/contact details                                                                                                                                                                                                                                                                                                                                                                                                 |
| Detailed shared responsibilities                                                                   | **Generalize and add the essence/right-against-either language**                                                                     | Better aligned with Article 26 and less operational                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Future company takeover paragraph                                                                  | **Keep but shorten**                                                                                                                 | A controller transition is material, but the present text speculates about subscriber workflow and consent analysis                                                                                                                                                                                                                                                                                                                                                                                       |
| Current data list                                                                                  | **Keep categories; regroup by source/context**                                                                                       | Durable expansion point and clearer Article 13 presentation                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Exact analytics fields, “anonymous session and event identifiers,” named button and success events | **Generalize**                                                                                                                       | Disclose categories and purposes, not event taxonomy; “anonymous” can be legally misleading where linkability remains                                                                                                                                                                                                                                                                                                                                                                                     |
| “We do not intentionally send your waitlist email…”                                                | **Keep the substantive separation; simplify** to “analytics does not receive information submitted in the waitlist form” if verified | This is meaningful and reassuring without describing code paths                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Purpose/legal-basis table                                                                          | **Keep and make it the canonical processing map**                                                                                    | Strong structure; prevents repetition elsewhere                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Waitlist/newsletter Section 4                                                                      | **Fold into purpose table and choices**                                                                                              | It repeats Sections 2, 3 and 8; retain only the distinction between requested launch message and optional marketing                                                                                                                                                                                                                                                                                                                                                                                       |
| US commercial-email implementation commitments                                                     | **Cut from Privacy Policy**                                                                                                          | CAN-SPAM message mechanics belong in operational controls, not a data notice; over-specific promises increase drift risk                                                                                                                                                                                                                                                                                                                                                                                  |
| Umami configuration bullets                                                                        | **Cut/generalize**                                                                                                                   | Flags such as DNT, identification feature, and tracking-code cookie behavior are changeable implementation details                                                                                                                                                                                                                                                                                                                                                                                        |
| Session hash, IP non-storage, query-parameter warning                                              | **Generalize** to network data, approximate location, URLs/referrers/campaign data; move link hygiene warning internal               | Users need the category and purpose, not hash mechanics or developer guidance                                                                                                                                                                                                                                                                                                                                                                                                                             |
| “No consent banner” risk assessment                                                                | **Cut entirely from the public policy**                                                                                              | A policy should describe processing and choices, not advocate the controller's legal conclusion. The existing internal legal research should retain this analysis                                                                                                                                                                                                                                                                                                                                         |
| Cloudflare/Umami in recipient section                                                              | **Keep** while they are current; consider a provider list later                                                                      | Vendor identity is useful here, but a separate list reduces policy churn as the stack grows                                                                                                                                                                                                                                                                                                                                                                                                               |
| “providers may process only…”                                                                      | **Generalize** to contractual/legally permitted purposes                                                                             | The absolute formulation may oversimplify independent legal obligations and provider roles                                                                                                                                                                                                                                                                                                                                                                                                                |
| EU storage intention and D1 `jurisdiction=eu` note                                                 | **Delete and replace**                                                                                                               | D1 only has a Western Europe location hint. Say international processing may occur and describe safeguards; keep verification details internal                                                                                                                                                                                                                                                                                                                                                            |
| Standard Contractual Clauses statement                                                             | **Keep only if contracts/data flows support it**                                                                                     | Article 13 requires transfer information, but do not present an aspirational safeguard as already in place                                                                                                                                                                                                                                                                                                                                                                                                |
| Retention list                                                                                     | **Keep the data-context structure; shorten and make periods auditable**                                                              | “Provider makes available” and annual-review routines are operational rather than meaningful periods/criteria                                                                                                                                                                                                                                                                                                                                                                                             |
| Security specifics                                                                                 | **Keep short and non-exhaustive**                                                                                                    | Useful reassurance, but avoid promising a fixed security design                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 16+ section                                                                                        | **Keep**                                                                                                                             | Required product position; revisit the UX before knowingly collecting age or serving minors                                                                                                                                                                                                                                                                                                                                                                                                               |
| EEA rights                                                                                         | **Keep; add explicit UODO identification/link and Article 26 wording**                                                               | Makes the practical complaint and joint-controller routes clear                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| US state-rights catalogue and 12-month category table                                              | **Consolidate** with global category/purpose/recipient sections and condition statutory rights on applicability                      | The current table duplicates the main notice and will expand badly; comprehensive state laws have thresholds. California's official CCPA overview lists applicability thresholds, while CalOPPA separately reaches commercial sites collecting identifiers such as email from California users: [California AG CCPA overview](https://oag.ca.gov/privacy/ccpa) and [CalOPPA explanation](https://oag.ca.gov/news/press-releases/attorney-general-kamala-d-harris-launches-new-tool-help-consumers-report) |
| DNT/GPC detailed behavior                                                                          | **Keep only verified, stable statements in an “Analytics and signals” paragraph**                                                    | CalOPPA calls for tracking disclosures, but technical promises must match actual behavior; see the [California AG tracking-disclosure guide](https://oag.ca.gov/sites/all/files/agweb/pdfs/cybersecurity/making_your_privacy_practices_public.pdf)                                                                                                                                                                                                                                                        |
| Contact section repeating all details                                                              | **Shorten**                                                                                                                          | One canonical identity section prevents inconsistencies                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

## Terms: proposed information architecture

### Recommended published outline now

Rename the document **Crystal Terms of Service** or **Crystal Service Terms**. This avoids a title change at launch and still permits the current scope to be narrow.

1. **Agreement and scope**
   - Define “Crystal,” “Services,” “you,” and “Providers.”
   - State when the Terms apply and how the electronic-service contract is formed and ended.
   - Say the Services currently consist of the public website and waitlist; additional Crystal services become covered when made available under these Terms or under identified supplemental terms.
2. **Who provides the Services and contact details**
   - Keep both individuals, postal/electronic addresses, and the fact that there is no company.
   - Provide one complaints/contact route.
3. **Eligibility**
   - 16+; authority to use the submitted email and, later, authority to act for an organization.
4. **Services and feature-specific terms**
   - Current website and waitlist description, free nature, what joining does and does not promise.
   - Reserve modular subsections/schedules for beta/early access, accounts, subscriptions, integrations, AI, and enterprise/order forms. Do not publish inactive modules as facts.
5. **Accounts and security** — add before accounts launch
6. **Acceptable use**
   - Keep the present anti-abuse, unauthorized access, malware, and unlawful-content rules; phrase them for all Services.
7. **Content and intellectual property**
   - Crystal materials and limited permission to use the Services.
   - Add user-content ownership, hosting licence, feedback, removal, export and post-termination treatment before uploads/editor features launch.
8. **AI features** — add before launch
   - Explain feature behavior and limitations, rights/responsibility for inputs, output use, third-party model providers, human review/high-risk prohibitions, and whether content is used for model training. Do not bury training rights in a generic content licence.
9. **Fees, subscriptions, taxes, cancellation and refunds** — add before payments
   - Put plan-specific economics in an order page/order form; keep governing billing rules in Terms.
10. **Third-party services and integrations**
11. **Changes to and availability of the Services**
12. **Suspension and termination**
13. **Privacy**
14. **Disclaimers and liability**

- Preserve mandatory consumer rights and non-excludable liability before any limitations.
- Add monetary caps or indemnity only after business model, entity and consumer/business split are known and reviewed.

15. **Complaints and dispute handling**

- Keep the Polish electronic-service complaints procedure explicit and usable.

16. **Governing law and courts**

- Keep Polish law with the mandatory consumer-protection savings clause.

17. **Changes to these Terms**

- Explain prospective effect and notice for material changes; do not rely on mere posting for materially adverse changes to an ongoing paid service.

18. **General terms**

- Severability, no waiver, assignment/successor, entire agreement, precedence of supplemental terms.

19. **Contact**

Poland's consolidated Act on Providing Services by Electronic Means requires regulations to be supplied free of charge before contracting in a retainable/reproducible form and to address service types/scope, technical requirements, unlawful content, formation/termination and complaints. See [Articles 5 and 8 of the official consolidated text](https://eli.gov.pl/api/acts/DU/2024/1513/text.html). This supports retaining those elements, but not a waitlist-only top-level architecture.

### Specific recommendations on the current Terms

| Current text/topic                                                      | Recommendation                                                       | Reason                                                                                                                                     |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Title “Website and Waitlist Terms”                                      | **Generalize** to “Terms of Service”                                 | Avoids an immediate rename/rewrite at product launch                                                                                       |
| Opening says future app, paid plans and licences require separate terms | **Replace**                                                          | It makes the document deliberately disposable. Cover later services through the same Terms plus supplemental terms activated before launch |
| Two providers and shared contact                                        | **Keep**                                                             | Legally meaningful identity information for an unincorporated Polish service                                                               |
| Waitlist as the entire “Service”                                        | **Nest under “Services currently available”**                        | Current accuracy without freezing the entire contract around a temporary feature                                                           |
| No subscription/access/date/price/functionality guarantee               | **Keep and generalize** as beta/waitlist/no-reliance language        | Useful now and reusable for previews; do not disclaim promises actually made in paid order terms                                           |
| Waitlist use prohibitions                                               | **Keep and broaden into Acceptable Use**                             | Already a good foundation for later product rules                                                                                          |
| 16+ and authority to use email                                          | **Keep in Eligibility**                                              | Stable rule; later add organizational authority                                                                                            |
| “Current browser / standard technologies / provider may charge”         | **Shorten**                                                          | Retain only meaningful technical requirements required for Polish electronic-service regulations; avoid vague consumer boilerplate         |
| Availability/maintenance sentence                                       | **Move** to service availability/changes                             | Durable general provision                                                                                                                  |
| Leaving waitlist and deletion/suppression                               | **Separate contract termination from privacy requests**              | Leaving a service and exercising deletion rights are legally distinct; cross-link the Privacy Policy                                       |
| Complaints                                                              | **Keep and make procedural**                                         | Required durable component: method, necessary information, response channel/time standard                                                  |
| Optional newsletter section                                             | **Cut from Terms**                                                   | Marketing consent and withdrawal are privacy/communications topics, not core service contract architecture                                 |
| Privacy section                                                         | **Keep as a short cross-reference**                                  | Avoid duplicating privacy promises in a contract                                                                                           |
| Website IP language                                                     | **Keep, broaden to Crystal materials**                               | Durable foundation for product interface/docs; later add user content separately                                                           |
| External services and processor oversight                               | **Keep third-party-service concept; cut processor-law sentence**     | Processor governance belongs in the Privacy Policy/internal contracts, not Terms                                                           |
| Liability section                                                       | **Keep its consumer-law-first approach; revisit before paid launch** | The restraint is appropriate now; future caps/remedies require the commercial model and legal review                                       |
| Changes by posting                                                      | **Generalize and strengthen notice/consent mechanics**               | Durable terms should distinguish minor prospective changes from material changes to ongoing subscriptions                                  |
| Polish law and consumer savings clause                                  | **Keep**                                                             | Appropriate baseline without purporting to override mandatory residence-country protections                                                |
| Contact details repeated in final section                               | **Shorten**                                                          | One canonical provider section reduces drift                                                                                               |

## What should remain outside the public documents

Maintain an internal legal/data appendix with:

- current systems and data flows, including D1 and Umami configuration;
- vendor role, DPA, subprocessor and transfer-mechanism verification;
- actual retention settings and deletion jobs;
- consent text/version history and suppression mechanics;
- the signed joint-controller arrangement;
- analytics/ePrivacy assessment and any decision to operate without a banner;
- age-gating/product-audience assessment;
- launch gates for accounts, payments, user content, AI, and model training; and
- US state-law threshold monitoring.

This is where the Western Europe D1 location hint, query-parameter risk, Umami event design, DNT configuration, and annual reviews belong. Public language should be generated from this source of truth but should not expose it verbatim.

## Launch gates for future modules

| Feature                      | Privacy Policy additions                                                                                     | Terms additions                                                                                                |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| Accounts / SaaS              | identity/profile, credentials, workspace/service activity, legal bases, retention                            | account security, licence/access, suspension, deletion/export                                                  |
| Payments                     | billing/contact/transaction/tax data, payment recipients, legal retention                                    | plans, fees, renewal, cancellation, refunds, taxes, price changes                                              |
| User content / collaboration | content, metadata, collaborators, sharing, moderation, export/deletion                                       | ownership, limited service licence, permissions, acceptable use, takedown, termination treatment               |
| AI features                  | exact inputs/outputs/feedback, provider disclosures, training/evaluation use, automated decisions, retention | AI limitations, input rights, output rights, prohibited high-risk use, provider dependencies, training promise |
| Integrations                 | third-party account/token/imported data and recipient/source details                                         | authorization, third-party terms, revocation, imported-content responsibility                                  |
| Company formation            | new controller identity, transition notice and lawful transfer assessment                                    | assignment/successor and new provider identity; do not imply a nonexistent company today                       |

## Priority actions before publication

1. Replace the waitlist-centric titles and opening scope using the durable outlines above.
2. Convert Privacy Section 3 into the single canonical purpose/legal-basis map and remove duplicative waitlist/newsletter and US-category restatements.
3. Rewrite the joint-controller paragraph to state the arrangement's essence and the right to approach either controller; execute the internal Article 26 arrangement.
4. Remove the entire public “no consent banner” legal assessment and all D1 configuration instructions.
5. Replace the EU-storage intention with accurate international-processing language; do not imply that the Western Europe hint is an EU jurisdiction restriction.
6. Move technical analytics details and operational retention/consent controls to the internal data map.
7. Keep Cloudflare and Umami disclosures at an appropriate provider/category level; leave the email provider unnamed until selected.
8. Add an explicit Terms formation/termination structure and keep the required Polish electronic-service elements.
9. Create pre-launch legal gates so account, payment, user-content and AI modules are added before collection or feature availability, not after.
10. Have Polish/EU and U.S. counsel review the publishable text once controller arrangements, exact data flows, safeguards, retention, and product claims are final.
