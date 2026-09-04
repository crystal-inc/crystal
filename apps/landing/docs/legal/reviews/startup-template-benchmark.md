# Startup legal-document benchmark: landing page + waitlist

**Prepared:** 4 September 2026<br />
**Scope:** public website, waitlist/newsletter, and a clean path toward later SaaS terms and privacy disclosures<br />
**Method:** comparison of first-party startup legal pages, archived first-party terms, official regulatory material, and clearly identified template/generator sources. Public pages are evidence of drafting patterns, not proof of compliance or legal review.

> This is a product-document benchmark, not legal advice. Applicability still depends on the operator, audience, actual data flow, and launch jurisdictions.

## Executive conclusion

The best pre-launch documents are **small because the product surface is small**, not because they omit difficult facts. They state exactly what joining the waitlist does, what it does not do, which emails will follow, which technical data and vendors are involved, when data is deleted, and how a person can leave. They do not describe accounts, payments, user content, AI processing, or broad sharing that does not yet exist.

The strongest reusable pattern is:

1. a short, factual **Privacy Notice** driven by a data-flow table;
2. short **Website & Waitlist Terms** that make clear a signup is only an expression of interest—not an account, purchase, guaranteed place, price, or launch promise;
3. a separate, explicit choice for **ongoing marketing/newsletter** if communications go beyond waitlist administration;
4. stable core sections plus optional modules added only when accounts, beta access, user content, billing, integrations, AI, or enterprise processing actually launch.

This is also the best route for EU/Poland and US coexistence: one truthful global core, a concise GDPR/EEA section and point-of-collection notice, then jurisdictional addenda only when their thresholds or subject matter genuinely apply.

## What the real startup documents show

| First-party example                                                                                             | Stage / drafting pattern                                                                                               | Waitlist specificity                                                                                                                          | Vendor / technical disclosure                                                                                                                                   | Extensibility                                                                                                                                                     | Benchmark lesson                                                                                                                                                                                                                                      |
| --------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [monthlet privacy policy](https://monthlet.ai/privacy/)                                                         | Small product with website, waitlist and desktop beta; highly product-specific                                         | Names email, language, signup time and user-agent; limits use to launch and closely related updates; gives a waitlist-specific retention rule | Names Cloudflare, a private Google Sheet, GitHub Releases and opt-in Google Analytics; separates raw IP, rotating hashes, local data and user-submitted reports | Scope paragraph separates website, waitlist, update endpoints, reports and the app/EULA, so new surfaces can be added deliberately                                | Best example of **technical truth in plain language**. The risk is over-detail that becomes stale unless engineering and legal docs are updated together.                                                                                             |
| [HyperFlow terms](https://www.gethyperflow.io/terms)                                                            | Founder-run Dutch private beta; compact plain-language terms                                                           | Says signup is free and results only in one confirmation and one invitation; newsletter/drip/marketing requires an additional opt-in          | Explains local processing and bring-your-own Anthropic key in the beta section                                                                                  | Clear modules for website, waitlist, beta, acceptable use, IP, termination, changes and governing law                                                             | Best example of separating **waitlist communications from marketing** and of acknowledging the actual operator before incorporation. Consumer-law review would still be needed before relying on its liability language.                              |
| [Gamma's archived 2023 terms](https://gamma.app/terms/3-24-2023)                                                | Credible startup's preserved early product terms, now linked from its [terms archive](https://gamma.app/terms/archive) | Defines a Waitlist inside “Beta Products”; states selection is discretionary and signup does not guarantee access                             | Discloses the third-party-account information used for waitlist signup; later clauses cover AI and accounts                                                     | Demonstrates how a narrow waitlist clause can survive inside a fuller SaaS agreement as beta, account and AI modules appear                                       | Good future-facing clause design. Too large for a landing-only product if copied wholesale.                                                                                                                                                           |
| [Cocoon website & UK waitlist terms](https://hellococoon.app/terms/)                                            | Pre-launch, waitlist-specific terms with a first-screen summary                                                        | Expressly says no account, payment, subscription, guaranteed founder pricing or fixed final feature set                                       | Technical processing belongs in its linked privacy policy rather than these terms                                                                               | Its contents list already provides future seams: scope, eligibility, communications, optional marketing, third parties, IP, availability, liability, law, changes | Strong example of **negative promises**: tell visitors what signup does _not_ create. Avoid importing promotion-specific clauses unless the same offer exists.                                                                                        |
| [Nemonic privacy policy](https://nemonic.app/privacy)                                                           | Self-described pre-launch policy, written as an “honest version”                                                       | Separates waitlist signup from beta-user data and identifies referral/campaign data                                                           | Explains Slack data and encrypted workspace tokens for beta users                                                                                               | Waitlist and beta are separate subsections, enabling replacement or expansion at launch                                                                           | Strong progressive-disclosure structure. A disclaimer that counsel will formalize later does not replace a complete present-day notice.                                                                                                               |
| [Raycast privacy policy](https://www.raycast.com/privacy) and [terms](https://www.raycast.com/terms-of-service) | Mature UK startup/legal suite and useful later-state reference                                                         | No longer landing-only                                                                                                                        | Explains local-first architecture, which features transmit data, AI-provider handling, cloud synchronization and controller/processor boundaries                | Separate privacy, terms, AUP and DPA surfaces show how policies split as product risk grows                                                                       | A good destination architecture, not a day-one template. Product architecture deserves first-class disclosure when it materially changes user expectations.                                                                                           |
| [Resend legal centre](https://resend.com/legal) and [subprocessors](https://resend.com/legal/subprocessors)     | Mature US SaaS legal suite; separate privacy, terms, cookie policy, AUP, DPA and subprocessor register                 | Not waitlist-specific                                                                                                                         | Public subprocessor register names provider, country and function                                                                                               | Excellent evidence of later modularization and procurement readiness                                                                                              | Keep a provider inventory from day one, but do not publish an enterprise-sized legal suite before the product needs it. Resend's privacy prose is boilerplate-heavy; company credibility does not make every clause a good fit for a pre-launch site. |
| [Linear privacy policy](https://linear.app/privacy)                                                             | Mature US SaaS policy with tables/categories and regional sections                                                     | Not waitlist-specific; covers accounts, payments and full service                                                                             | Mostly provider categories, with Stripe named; separates controller and processor roles                                                                         | Clear later-state sections for tracking, retention, children, US state rights and EU rights                                                                       | Useful checklist, poor copy source for a waitlist. Its breadth illustrates how premature “future proofing” can create claims about data and features that do not exist.                                                                               |

### Patterns worth copying

- **Scope first.** Say “this notice covers the website and waitlist” before defining abstractions.
- **Purpose next to data.** “Email — to confirm your signup and invite you at launch” is clearer than separate, generic catalogues of data and purposes.
- **Administrative email versus marketing.** Confirmation, position/invitation and security messages should be distinguished from newsletters, offers and drip campaigns.
- **Concrete retention.** Prefer an event or period (“until launch plus 90 days”, “until you unsubscribe”, “12 months after the last waitlist email”) over “as long as necessary” standing alone.
- **Name important processors and their jobs.** A short table for hosting/database, email delivery and analytics is more useful than “trusted third parties”. Link a separate provider page later if the list grows.
- **Say what does not happen.** No payment, account, guaranteed access, sale of data, ad tracking or AI training—only if each statement is true.
- **Modular growth.** Keep website/waitlist rules stable; add beta, accounts, customer content, billing, AI and enterprise-processing modules when those flows exist.
- **A visible effective date and contact route.** These are operational controls as much as legal prose.

### Patterns to avoid

- Treating a privacy policy as consent (“by using the site, you consent to this policy”). A notice explains processing; consent, when relied on, should be a specific, informed affirmative action.
- Claiming every imaginable data type, purpose or recipient “including but not limited to”. This weakens transparency and can become an inaccurate public representation.
- Day-one definitions for accounts, affiliates, payments, user content, social logins and subscriptions on a site that has none.
- A single checkbox that bundles waitlist operation, privacy-policy acceptance, terms acceptance and broad marketing.
- Indefinite retention with no waitlist lifecycle or deletion trigger.
- Generic “industry-standard security” or “100% secure” language. Describe proportionate controls without guarantees.
- Copying US-only age, arbitration, class-waiver, warranty or statutory-rights language into an EU consumer-facing launch without local review.
- Naming vendors from a template instead of the production data flow, or omitting infrastructure because it feels “technical”.

## Real document versus generator boilerplate

Template tools are useful as **issue spotters**, but a generated policy is not a data inventory and boilerplate is not future readiness.

| Source                                                                                                 | What it is useful for                                                                            | Generic signatures / failure mode                                                                                                                 | Recommended use                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| [TermsFeed SaaS privacy template](https://www.termsfeed.com/blog/sample-saas-privacy-policy-template/) | Broad checklist for collection, use, transfers, disclosure, security, links, changes and contact | Self-identifies as generated; opens with interpretation/definitions and assumes “Account”, devices, broad usage data, transfers and SaaS features | Use the headings as a gap check; delete every clause not supported by the actual site. Do not start from the prose.                             |
| [TermsFeed SaaS terms template](https://www.termsfeed.com/blog/sample-saas-terms-conditions-template/) | Checklist for later accounts, content, IP, termination, liability and governing law              | Long definition block for Affiliate, Account, Content, Feedback and third-party social media; assumes a functioning SaaS product                  | Reserve for the account/beta launch. A landing-only terms document should be much shorter.                                                      |
| [Termly privacy template](https://termly.io/resources/templates/privacy-policy-template/)              | Multi-jurisdiction checklist with blanks and generator workflow                                  | Breadth can encourage every regional clause and category regardless of applicability                                                              | Use after mapping facts and applicable laws; customize and remove inapplicable material, as Termly itself instructs.                            |
| [iubenda generator](https://www.iubenda.com/en/help/140436-free-privacy-policy-generator-2/)           | Clause library, customization and ongoing update service                                         | Generator output can fragment a simple waitlist flow into many legalistic service clauses                                                         | Useful when the vendor inventory is accurate and someone owns ongoing configuration; generated output still needs product and local-law review. |

**Practical authenticity test:** every material sentence should be traceable to (a) a live form field, (b) a production log/cookie/storage behavior, (c) a contracted vendor, (d) a real communication, (e) a specific legal rule, or (f) an actual product/contract risk. If it cannot, it is likely speculative boilerplate.

## EU, Poland and US baseline

### EU / EEA and Poland

GDPR Article 13 requires information at collection including controller identity/contact details, purposes and legal bases, legitimate interests where used, recipients, international transfers, retention, rights, complaint route, whether provision is required and relevant automated decision-making. The [official GDPR text](https://eur-lex.europa.eu/legal-content/EN/ALL/?uri=celex%3A32016R0679) is the authoritative checklist.

The EDPB says online privacy information should be concise, transparent, intelligible, easily accessible and in plain language; it specifically supports layered notices to reduce information fatigue. Its [transparency guidelines](https://www.edpb.europa.eu/system/files/2023-09/wp260rev01_en.pdf) and [SME guidance](https://www.edpb.europa.eu/sme/be-compliant/respect-individuals-rights_en) support a short first layer beside the form with a linked complete notice. Poland's UODO similarly emphasizes retention, withdrawal of consent and the right to complain to the President of UODO ([UODO guidance](https://uodo.gov.pl/pl/701/4460)).

For Polish launch emails and newsletters, Article 398 of the **Prawo komunikacji elektronicznej** prohibits electronic direct marketing/commercial information without prior consent and says supplying an identifying electronic address for that purpose may express consent. Article 399 separately governs storing or accessing information on an end device (the cookie/similar-technology issue). See the [official consolidated act, Dz.U. 2024 poz. 1221](https://isap.sejm.gov.pl/isap.nsf/DocDetails.xsp?id=WDU20240001221). A precise signup label is therefore critical: “send me the launch invitation” should not silently become an unlimited newsletter.

Operational recommendation for a Poland/EU-first waitlist:

- show a one-sentence first layer beside the submit button: controller, email purpose, legal basis/consent where applicable, withdrawal/unsubscribe, and link to the full notice;
- record the notice/consent version, timestamp, source and exact scope;
- use double opt-in when reliable address ownership and demonstrable consent matter (good evidence/control, not a universal statutory formula);
- keep optional newsletter consent separate from the action needed to administer the requested waitlist;
- identify non-EEA processing and the transfer safeguard actually used; do not say merely that “data may be transferred worldwide”.

### United States

For commercial email, the FTC's [CAN-SPAM compliance guide](https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business) requires accurate sender/header and subject information, a postal address, a clear opt-out and honoring opt-outs within 10 business days; it warns that a membership or subscription does not remove opt-out duties. It also distinguishes narrowly defined transactional/relationship messages from commercial ones. Product-update or launch email can be commercial, so a compliant footer and suppression process are sensible even for an opted-in waitlist.

California's Attorney General explains that CalOPPA applies to commercial websites/online services collecting personally identifiable information from California consumers and requires a conspicuously posted privacy policy; its summary identifies categories collected, third-party sharing, review/change routes, effective date and tracking disclosures ([California DOJ overview](https://oag.ca.gov/privacy/facts/online-privacy/privacy-policy)). Other state comprehensive privacy laws have thresholds and exemptions; do not paste a 50-state rights catalogue into a tiny policy without an applicability assessment. A globally accessible US startup can still use a short accurate core and add state supplements when triggered.

## Recommended reusable outline

### A. Privacy Notice — publish now

Target roughly **900–1,500 words** for a simple site, shorter if there is no analytics. Use direct headings, a summary table and links rather than a definitions section.

1. **Who we are and scope**
   - Legal/operator name, trading name, address or country, privacy email.
   - “Covers the public website, waitlist and messages related to that waitlist.”
   - Explicit exclusions: future app/account/beta is not yet available and will receive updated terms before use.
2. **At-a-glance summary**
   - What is collected; why; who receives it; deletion trigger; how to leave.
3. **Data, source, purpose and legal basis**
   - Waitlist fields (usually email; name/role only if genuinely collected).
   - Submission evidence (timestamp, form/notice version, consent state).
   - Essential security/abuse data (for example IP and user-agent only if actually logged/retained).
   - Site analytics/cookies, separated into essential and optional.
   - Direct contact/support messages.
4. **Waitlist and newsletter communications**
   - Enumerate expected messages: confirmation, material waitlist update, beta invitation, launch notice.
   - State whether a newsletter exists. If optional, explain the separate choice and unsubscribe route.
5. **Service providers and transfers**
   - Table: provider, function, data involved, processing region/transfer mechanism or link.
   - Say providers act on instructions where accurate; distinguish independent controllers.
6. **Retention**
   - One rule per data set plus suppression-list handling after unsubscribe.
7. **Sharing and corporate events**
   - Providers, legal necessity, professional advisers, and a narrowly worded business-transfer clause.
   - Sale/sharing/targeted-ad statements only when definitions and facts have been checked.
8. **Security**
   - Brief, non-absolute statement tied to real access controls and transport/storage protections.
9. **Your choices and rights**
   - Unsubscribe/withdrawal first; then access, correction, deletion, restriction, portability, objection and complaint where applicable.
   - Poland: name the President of UODO as supervisory authority when the Polish controller/establishment context supports it.
10. **Children**
    - Audience/age position grounded in the product; avoid importing “13” or “18” mechanically.
11. **Changes and contact**
    - Effective date, material-change notice method, privacy request address.

Suggested expandable data table:

| Activity            | Data                                    | Purpose                                                      | EU legal basis                                                                 | Recipient / location          | Retention                                                                  |
| ------------------- | --------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------ | ----------------------------- | -------------------------------------------------------------------------- |
| Join waitlist       | Email, timestamp, notice version        | Confirm request; manage queue; send invitation/launch notice | Consent or other counsel-confirmed basis                                       | Database host; email provider | Until invitation cycle ends + stated cleanup period, or earlier withdrawal |
| Optional newsletter | Email, consent timestamp/version        | Product/news marketing                                       | Consent                                                                        | Email provider                | Until unsubscribe; minimal suppression record as needed                    |
| Protect form        | IP/user-agent or bot token, if retained | Rate limiting and abuse prevention                           | Legitimate interests, subject to assessment                                    | Host/security vendor          | Short fixed window                                                         |
| Site analytics      | Exact events/identifiers                | Measure site performance/interest                            | Consent where required, or assessed alternative for strictly limited analytics | Analytics vendor              | Vendor/configured period                                                   |

### B. Website & Waitlist Terms — publish now

Target roughly **600–1,000 words**. If the landing page only presents information and collects email, terms should not pretend to govern a full SaaS application.

1. **Operator, scope and acceptance mechanism**
2. **What the site is** — information about a planned product; descriptions may change
3. **What joining the waitlist means**
   - free expression of interest;
   - no account, purchase, subscription or payment;
   - no guaranteed access, position, date, feature, price or availability;
   - communications that are part of waitlist administration.
4. **Eligibility and honest signup** — valid address, own address, age/market limits if real
5. **Acceptable website use** — short list: unlawful use, interference, automated abuse, impersonation
6. **Intellectual property and permitted use of site materials**
7. **Third-party links/services**
8. **Pre-launch information; availability; no reliance** — proportionate wording, subject to mandatory law
9. **Liability** — modest, jurisdiction-aware, with mandatory consumer rights preserved
10. **Leaving the waitlist / suspension for abuse**
11. **Changes, governing law and contact** — do not use governing-law language to erase non-waivable consumer protections

### C. Add only when triggered

| Product trigger          | Add or split out                                                                                                              |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| Private beta invitations | Beta module: invitation, confidentiality if genuinely needed, feedback, test-data warning, “as is”, revocation, beta deletion |
| Accounts/authentication  | Account eligibility, credentials, organization/workspace control, termination and account-data privacy rows                   |
| User uploads/content     | Ownership, limited service license, prohibited content, takedown/reporting, retention/export                                  |
| AI features              | Inputs/outputs, model providers, training/retention settings, human review, accuracy and prohibited/high-risk uses            |
| Paid plans               | Order flow, prices/taxes, renewal, cancellation, refunds, EU consumer information and digital-content rules                   |
| Integrations             | Third-party authorization, imported data, role allocation, disconnection and deletion behavior                                |
| B2B customer data        | DPA, subprocessor page, security schedule, controller/processor split and international transfer terms                        |
| Community/public sharing | Acceptable Use Policy, moderation, reporting, licenses and visibility defaults                                                |

## Concise wording models

These are structural examples, not final legal text:

> **Join the waitlist.** We use your email to confirm your request, manage the waitlist, and tell you when access is available. Joining does not create an account or guarantee access, timing, features, or pricing. See the Privacy Notice for retention, providers and your rights.

> **Optional updates.** Tick this separate box if you also want occasional product news. You can unsubscribe at any time. Leaving product news does not remove your waitlist request unless you ask us to remove that too.

> **Retention.** We keep your waitlist record until the invitation cycle ends and then delete it within [period], unless you withdraw earlier. After an unsubscribe, we may retain the minimum information needed to ensure we do not send further marketing.

> **Product status.** The site describes a product in development. Features, release timing and pricing may change. Before you create an account, start a paid plan or use a beta, we will show you the terms that apply to that service.

## Final recommendation

Adopt the **monthlet/HyperFlow level of present-tense specificity**, Gamma's narrow “no guaranteed beta access” concept, and the modular future architecture visible in Raycast/Resend. Avoid the broad catalogues and definition-heavy prose found in generic SaaS templates and in some mature-company policies.

The reusable source of truth should not be the legal prose itself. Maintain a small processing register beside it—form fields, logs, cookies, vendors, regions, retention, message types and consent versions—and generate policy changes from changes to that register. That is what makes a short pre-launch notice both accurate today and maintainable as the product becomes SaaS.

## Source index

### First-party startup documents

- [monthlet — Privacy policy](https://monthlet.ai/privacy/)
- [HyperFlow — Terms of use](https://www.gethyperflow.io/terms)
- [Gamma — archived Terms of Use, 24 March 2023](https://gamma.app/terms/3-24-2023)
- [Gamma — Terms archive](https://gamma.app/terms/archive)
- [Cocoon — Website & UK Waitlist Terms](https://hellococoon.app/terms/)
- [Nemonic — Privacy policy](https://nemonic.app/privacy)
- [Raycast — Privacy Policy](https://www.raycast.com/privacy)
- [Raycast — Terms of Service](https://www.raycast.com/terms-of-service)
- [Resend — Legal centre](https://resend.com/legal)
- [Resend — Subprocessors](https://resend.com/legal/subprocessors)
- [Linear — Privacy Policy](https://linear.app/privacy)

### Official law and regulator guidance

- [GDPR, Regulation (EU) 2016/679](https://eur-lex.europa.eu/legal-content/EN/ALL/?uri=celex%3A32016R0679)
- [EDPB/WP29 Guidelines on transparency](https://www.edpb.europa.eu/system/files/2023-09/wp260rev01_en.pdf)
- [EDPB SME guide: respect individuals' rights](https://www.edpb.europa.eu/sme/be-compliant/respect-individuals-rights_en)
- [Polish UODO: information obligations](https://uodo.gov.pl/pl/701/4460)
- [Polish Electronic Communications Law, Dz.U. 2024 poz. 1221](https://isap.sejm.gov.pl/isap.nsf/DocDetails.xsp?id=WDU20240001221)
- [FTC: CAN-SPAM compliance guide](https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business)
- [California DOJ: How to Read a Privacy Policy / CalOPPA](https://oag.ca.gov/privacy/facts/online-privacy/privacy-policy)

### Templates and generators (not company practice evidence)

- [TermsFeed — SaaS Privacy Policy Template](https://www.termsfeed.com/blog/sample-saas-privacy-policy-template/)
- [TermsFeed — SaaS Terms & Conditions Template](https://www.termsfeed.com/blog/sample-saas-terms-conditions-template/)
- [Termly — Privacy Policy Template](https://termly.io/resources/templates/privacy-policy-template/)
- [iubenda — Privacy Policy Generator](https://www.iubenda.com/en/help/140436-free-privacy-policy-generator-2/)
