# Crystal landing: privacy, waitlist and newsletter research

**Status:** research record supporting the English public-document drafts<br />
**Scope:** European Union (with Poland as the likely EU establishment) and United States<br />
**Last reviewed:** 3 September 2026

> This document is a product and engineering analysis, not legal advice. The current operators, contact details, age threshold and core retention approach are confirmed. Future vendors and product modules must be reviewed when introduced.

## Executive recommendation

For the current landing, Crystal should publish two modular documents in English:

1. a **Privacy Policy**, linked directly next to the waitlist form and in the footer; and
2. **Terms of Service** containing the electronic-service rules needed for the current website and waitlist and a stable structure for later feature-specific modules.

Do not add a required “I accept the Privacy Policy” checkbox. A privacy policy is information, not a contract or a substitute for consent. Use the submit action itself for the narrowly described waitlist request, and add one **optional, unchecked newsletter checkbox** for broader product news and marketing.

Use the stricter EU opt-in model globally. It works in the US as well, gives cleaner evidence, and avoids maintaining regional form variants. For US commercial email, also meet CAN-SPAM requirements in every message.

Do not draft a complete product ToS yet. Add one before accounts, an editor, uploads, AI processing, collaboration, paid plans or other substantive product access become available.

## What the landing currently does

The repository currently shows this data flow:

| Activity                    | Data                                                                                                                     | Destination                               | Current purpose                          |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------- | ---------------------------------------- |
| Waitlist form               | Normalized email address and submission time                                                                             | Cloudflare D1 database `crystal-waitlist` | Notify the person when Crystal opens     |
| Page analytics              | Page URL including query string, referrer, device/browser data, approximate location derived from IP, session identifier | Umami Cloud, configured for its EU region | Aggregate traffic and campaign analytics |
| CTA analytics               | Event name and placement (`hero` or `navigation`)                                                                        | Umami Cloud                               | Compare CTA engagement                   |
| Successful signup analytics | Event name only                                                                                                          | Umami Cloud                               | Count completed signups                  |

The implementation does not send the submitted email address to Umami and does not call Umami's user identification API. That separation should be preserved.

The current Umami configuration excludes URL hashes and honors browser Do Not Track, but it does **not** exclude query strings. Umami therefore records campaign parameters such as UTMs. Never place email addresses, invite tokens or other personal data in landing-page query parameters. Consider an allow-list for campaign parameters before adding links that may contain identifiers.

The D1 setup documentation says the database was created with a Western Europe location. Cloudflare says a location hint influences placement but does not guarantee that data stays in that region; only an `eu` jurisdiction restriction provides that guarantee, and it must be selected when the database is created. The actual production database should be checked before the Privacy Policy claims EU-only storage. See [Cloudflare's D1 data location documentation](https://developers.cloudflare.com/d1/configuration/data-location/).

## Minimum public documents

### Operating before a company exists

A company is not required in order to collect waitlist emails. Until a company is formed, the controller is the individual who decides why and how the Crystal waitlist is operated. The Privacy Policy must identify that person by their real name and provide usable contact details; “Crystal” alone is only a product name and cannot be presented as the legal controller.

A contact email is necessary in practice and is the cleanest channel for privacy requests, but it is not the only identifying information needed. GDPR Article 13 requires the controller's identity and contact details. If the Polish Act on Providing Services by Electronic Means applies, its Article 5 expressly requires an individual service provider to disclose electronic addresses as well as their name, place of residence and address. The Act's definition can include a natural person carrying on profit-making or professional activity even incidentally, so the absence of a registered company does not automatically remove those duties.

The practical pre-company options are:

1. operate the waitlist now under a named founder, publish the required contact/address information and use a dedicated Crystal email; or
2. if the founder does not want a private address published, pause new collection until there is a legitimate business/correspondence address or a company, after confirming the chosen address structure with Polish counsel.

Do not invent a company name, registered office or anonymous “Crystal team” controller. A mail-forwarding or virtual-office address should only be used if it is genuinely the provider's legally usable address, not merely to hide the controller.

When a company is later formed, the list does not silently become the company's data. Update the policy, inform subscribers about the controller change and document the transfer before the new entity begins using the data. In particular, do not assume that an individual's newsletter consents automatically cover a different future controller; assess whether fresh consent is required. The waitlist should not be sold, shared or reused for a broader purpose during that transition.

### 1. Privacy Policy — required now

The policy should be written in clear English because Crystal is an English-language service offered globally. The team has chosen not to maintain Polish translations while the product is not localised or specifically marketed to Polish consumers. Reassess this decision before introducing a Polish-language product or Polish consumer campaign because the Polish Language Act can require Polish consumer contracts and information when its territorial conditions are met.

At minimum it should state:

- the controller's exact legal name, legal form, registered address and privacy contact;
- what is collected: email, signup timestamp, basic request/security logs, and the analytics fields actually processed by Umami;
- each purpose and legal basis, separately for the launch waitlist, optional newsletter, security/abuse prevention and analytics;
- recipients or categories of recipients, naming Cloudflare, Umami and the future email delivery provider where useful;
- where data is processed and the relevant transfer safeguards, without claiming EU-only processing until verified;
- concrete retention periods or objective criteria;
- EU rights, withdrawal of consent and the right to complain to a supervisory authority;
- US privacy choices and a contact method for access, correction or deletion requests, with statutory rights qualified by jurisdiction and applicability;
- whether Crystal sells or shares personal data for cross-context behavioural advertising (the current answer should be “no” if practices remain as mapped);
- how the site responds to Do Not Track and Global Privacy Control signals;
- whether third parties collect data through the site;
- how material policy changes will be communicated and the effective date;
- the policy on children; and
- whether providing an email is voluntary and that joining the waitlist is impossible without it.

This is directly aligned with the information-at-collection duties in [GDPR Article 13](https://eur-lex.europa.eu/legal-content/EN/TXT/?qid=1637056463342&uri=CELEX%3A32016R0679). California's CalOPPA is separately important because it applies to a commercial site collecting identifiers such as email from California consumers without the CCPA's revenue threshold. The California Attorney General describes the required categories, sharing, review/change process, effective date and online-tracking disclosures in its [CalOPPA guidance](https://oag.ca.gov/news/press-releases/attorney-general-kamala-d-harris-launches-new-tool-help-consumers-report).

### 2. Electronic Services Terms — likely required if operated from Poland

Poland's Act on Providing Services by Electronic Means requires a service provider to make identifying/contact details easily accessible and provide regulations before an electronic service is used. The regulations must be available in a form the user can retain and should cover the type and scope of service, technical requirements, prohibition of unlawful content, formation/termination and complaints. See the official consolidated text, especially [Articles 5 and 8](https://eli.gov.pl/api/acts/DU/2024/1513/text.html).

For the current landing, this can be a short document covering:

- who provides the landing and waitlist service;
- the service: accepting an email address and sending the requested launch notification;
- basic technical requirements;
- free-of-charge nature of the waitlist;
- rules against abuse and unlawful submissions;
- how to leave the waitlist and request deletion;
- complaints and contact details; and
- when the terms take effect.

Whether Polish UŚUDE applies depends on the operating entity and establishment. Confirm the entity before treating this conclusion as final.

### 3. Full product Terms of Service — later

A full US-facing SaaS ToS becomes important before the product is usable. It should then address accounts, eligibility, acceptable use, user content and code ownership, AI inputs/outputs and providers, licences, confidentiality, service availability, payments/refunds, termination, disclaimers, limitation of liability, indemnity, governing law and dispute handling. Those provisions would be mostly fictional today, so publishing them now would create promises and assumptions that may soon be wrong.

## Recommended waitlist and newsletter UX

The form should distinguish two purposes:

1. **Waitlist / launch notice.** The surrounding text and button should unambiguously say that submitting the email joins the Crystal waitlist and results in a launch email. A separate checkbox is not necessary merely to repeat that request.
2. **Newsletter / broader marketing.** Add an optional checkbox, unchecked by default. A person must be able to join the waitlist without selecting it.

Suggested structure, to be finalized after the controller name is known:

> Email address<br />
> [ Join the waitlist ]<br />
> ☐ Send me occasional Crystal product updates, articles and offers. I can unsubscribe at any time.<br />
> By joining, you agree to the Terms of Service and acknowledge the Privacy Policy.

“Acknowledge” is intentional; do not say that the person “consents to the Privacy Policy.” Consent must be specific, informed, affirmative and as easy to withdraw as to give under [GDPR Article 7](https://eur-lex.europa.eu/legal-content/EN/TXT/?qid=1721794415877&uri=CELEX%3A32016R0679) and the [EDPB consent guidelines](https://www.edpb.europa.eu/documents/guideline/guidelines-052020-on-consent-under-regulation-2016679_en).

For Poland/EU marketing email, prior consent is the conservative and practical standard under Article 398 of the [Polish Electronic Communications Law](https://eli.gov.pl/api/acts/DU/2024/1221/text/T/D20241221L.pdf). The act allows consent to be expressed by providing an electronic address specifically for receiving commercial information. The dedicated optional checkbox remains the cleaner evidence for a newsletter that is broader than the requested launch notice.

For US recipients, the federal CAN-SPAM Act generally does not require prior opt-in, but commercial messages need accurate headers and subjects, ad identification where applicable, a valid physical postal address, a clear opt-out mechanism, and opt-outs honoured within ten business days. The sender remains responsible when a vendor sends on its behalf. See the [FTC's CAN-SPAM compliance guide](https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business). Applying EU-style opt-in globally is simpler and more privacy-friendly than relying on the looser US rule.

Use double opt-in if the email platform supports it. It is not a universal legal requirement, but it improves address quality and evidence. Keep a versioned record of what the person chose; do not collect extra identifiers merely to create evidence.

## Data model and operational changes before newsletter launch

The current database stores only `email` and `created_at`. Before adding the newsletter checkbox, store enough information to prove and honour the choice:

- `newsletter_consent_at` — nullable;
- `newsletter_consent_version` — nullable, tied to immutable consent wording;
- `source` or form version if there will be multiple signup surfaces;
- withdrawal/unsubscribe timestamp or a separate suppression record; and
- waitlist status if launch notices and ongoing newsletters will have different lifecycles.

Do not treat silence or the existing waitlist list as newsletter consent. Existing addresses may receive the narrowly requested launch notice, but should not be silently migrated into general marketing.

Operationally, Crystal also needs:

- a privacy inbox, ideally on the Crystal domain;
- a valid business postal address for US commercial email;
- an unsubscribe endpoint that works without login and without collecting more than necessary;
- a documented deletion/request workflow;
- processor agreements for Cloudflare, Umami and the future email provider;
- a small internal processing register and consent-copy change log;
- access controls and a deletion/export method for D1; and
- a periodic check of US state-law thresholds as the audience grows.

## Retention proposal

Choose and document real periods before publishing the policy. A sensible starting proposal is:

| Data                    | Proposed period                                                                                                                                                                              | Reason                                                                                     |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Waitlist email          | While development and the launch/early-access rollout remain active; review necessity at least annually; delete or anonymize when the waitlist purpose ends unless newsletter consent exists | Allows a long pre-launch and staged rollout while keeping retention tied to a real purpose |
| Newsletter subscription | Until withdrawal                                                                                                                                                                             | Ongoing purpose chosen by the subscriber                                                   |
| Suppression record      | Minimal email/hash and withdrawal evidence for a documented limitation period                                                                                                                | Prevents accidental re-mailing and supports compliance evidence                            |
| Umami analytics         | Short configured period appropriate to useful trend analysis                                                                                                                                 | Data minimisation; exact value must match the Umami account setting                        |
| Security logs           | A short fixed period, extended only for an incident                                                                                                                                          | Abuse prevention and investigation                                                         |

These are product recommendations, not facts about the present configuration. The owner must approve them and engineering must implement them before the policy states them.

## Umami and the no-banner objective

Umami describes its default product as cookie-free, without fingerprinting and without stored personal data. Its documentation also says that it derives sessions using a hash that includes IP address and user agent, uses IP for approximate geography without storing the IP, and records the page URL including query parameters. See [Umami's FAQ](https://docs.umami.is/docs/faq), [metric definitions](https://docs.umami.is/docs/metric-definitions) and [session documentation](https://docs.umami.is/docs/sessions).

Cookie-free is not the same as automatically exempt from EU consent. The final EDPB guidance on the ePrivacy terminal-equipment rule says it covers more than cookies, can cover information generated by a browser and sent by JavaScript, and requires the consent/exemption analysis case by case. Even IP-only tracking may fall within scope. See [EDPB Guidelines 2/2023](https://www.edpb.europa.eu/system/files/documents/2024-10/edpb_guidelines_202302_technical_scope_art_53_eprivacydirective_v2_en_0.pdf). Analytics is difficult to characterize as strictly necessary to deliver a waitlist page.

There is also evidence of a more pragmatic regulatory practice: the Polish data protection authority states that one of its own sites uses Plausible without cookies or personal-data collection and presents no cookie banner for that analytics setup. See the [UODO site privacy information](https://sdt.uodo.gov.pl/pl/1/255). That is useful evidence, but it is not a general ruling that every cookie-free client-side analytics implementation is exempt.

Crystal therefore has three defensible product choices:

| Choice                                                                                      | Banner |              Legal risk | Product impact                                                                                                |
| ------------------------------------------------------------------------------------------- | -----: | ----------------------: | ------------------------------------------------------------------------------------------------------------- |
| Gate Umami until consent                                                                    |    Yes |                  Lowest | Adds the UI the team wants to avoid and loses pre-consent analytics                                           |
| Remove client-side analytics; use minimal aggregate server-side operational metrics         |     No | Lowest no-banner option | Less campaign/session detail; must still minimise logs and disclose processing                                |
| Keep minimized Umami without a banner, document the analysis and obtain EU counsel sign-off |     No |                Residual | Preserves current analytics; cookie-free and DNT settings help, but do not eliminate the EDPB/PKE uncertainty |

If “no banner” is a firm requirement, the safest architecture is the second option. If Crystal keeps Umami, retain `data-do-not-track`, avoid identification, exclude sensitive query parameters, use the EU region, execute/accept the relevant [Umami DPA](https://umami.is/umami-dpa.pdf), and describe the processing accurately.

## EU and US scope together

The operating entity is decisive:

- If the controller is established in the EU, GDPR applies to processing in the context of that establishment regardless of where processing occurs or whether a user is in the US. See [GDPR Article 3](https://eur-lex.europa.eu/legal-content/EN/TXT/PDF/?uri=CONSIL%3APE_17_2016_INIT).
- If the controller is US-only but offers the service to people in the EU or monitors their behaviour there, GDPR can still apply; an EU representative may then be required unless an exemption applies.
- EU servers do not remove US consumer-law duties when the service targets Americans, and they do not by themselves prove GDPR compliance.

There is no single general US federal privacy law equivalent to GDPR. For a small waitlist, the most immediate US duties are accurate privacy promises under the FTC Act, CAN-SPAM for commercial email, CalOPPA for California visitors, and COPPA if the service is directed to children under 13 or knowingly collects their data. The [FTC's COPPA page](https://www.ftc.gov/legal-library/browse/rules/childrens-online-privacy-protection-rule-coppa) explains that trigger.

Broad state privacy laws usually have thresholds. For example, the CCPA currently covers qualifying for-profit businesses doing business in California that meet at least one of its revenue, 100,000-consumer/household, or 50%-of-revenue-from-sale/sharing tests; the current revenue threshold is $26.625 million. See the [California Privacy Protection Agency FAQ](https://cppa.ca.gov/faq). Colorado and Oregon use similarly material processing thresholds. A small, non-selling waitlist likely starts below them, but Crystal should not hard-code that assumption into public text: review thresholds as volume, revenue and business practices change.

Adopt a global privacy-request channel now. It costs little, avoids unpleasant regional routing, and makes later state-law compliance easier. Do not promise rights or response deadlines that operations cannot actually meet; state that rights apply subject to relevant law.

## Competitor comparison

These products are further along than Crystal, so their legal stacks are useful as structure references, not copy templates.

| Product                                                  | What it publishes / does                                                                                                                                                       | Useful pattern                                                                   | What not to copy now                                                                                                                 |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Opacity, now redirecting to [Zoah](https://opacity.com/) | The current landing waitlist offers a separate “product updates and announcements” checkbox; the old Opacity homepage, Privacy and Terms URLs now redirect to Zoah             | Exact separation between waitlist purpose and optional updates                   | Treating old-brand documents as current; the redirects illustrate why entity and product names must stay consistent during a rebrand |
| [Paper](https://paper.design/legal)                      | Legal hub with Privacy, Terms, DPA and a named [subprocessor list](https://paper.design/legal/subprocessors)                                                                   | Clear document separation and transparent vendors                                | Full SaaS, payments, accounts, AI and customer-content provisions before those flows exist                                           |
| [Pen](https://www.pen.dev/privacy-policy)                | Detailed privacy policy with EU legal bases, US sections, vendor disclosures and a retention table; separate [Terms](https://www.pen.dev/terms-of-use), EULA and subprocessors | Concrete data-purpose-retention mapping; separate documents by function          | Desktop/EULA, account, subscription and AI-content language unrelated to the landing                                                 |
| [Lovable](https://lovable.dev/privacy)                   | Mature global privacy policy plus Terms, product terms, DPA, cookie controls, US opt-out page and [subprocessors](https://lovable.dev/subprocessors)                           | A useful picture of the legal stack Crystal may need as a mature paid AI product | Enterprise and product complexity, consent UI and contractual machinery that do not match the MVP                                    |

The strongest immediate pattern is Opacity's optional updates checkbox combined with Pen's explicit data-purpose-retention table. Paper and Lovable are better used as a roadmap for the product-launch stage.

## Launch checklist

Before publishing the waitlist as a legally complete EU/US flow:

- [x] Identify both founders as joint controllers and approve their contact details for publication while no company exists.
- [x] Use `support@crystal.design` as the shared privacy contact, with both founders sharing responsibility.
- [x] Approve purpose-based retention criteria with at least annual reviews for the waitlist and analytics.
- [ ] Publish the Privacy Policy and link it next to the form and in the footer.
- [ ] If operated from Poland, publish concise Electronic Services Terms and expose required provider details.
- [ ] Keep the waitlist purpose separate from an optional, unchecked newsletter consent.
- [ ] Add versioned consent/withdrawal fields before enabling the newsletter checkbox.
- [ ] Before sending launch or newsletter email, select an email provider, sign its DPA, document its region/subprocessors and implement unsubscribe; do not name a provider in the policy before one is selected.
- [ ] Include accurate sender identity and a valid postal address in US commercial email.
- [x] Record that the production D1 database has a Western Europe location hint, not a confirmed EU jurisdiction restriction, and avoid public EU-only storage claims.
- [x] Confirm the Umami Cloud EU region and the minimized, no-banner configuration; preserve DNT, no identification and no email in events, and review continued analytics necessity at least annually.
- [x] Set a global minimum age of 16 for the website, waitlist and newsletter; do not knowingly collect data from people under 16.
- [x] Replace the waitlist-only document with modular Terms of Service; add account, payment, content, AI and other feature terms before those features launch.

## Information needed before drafting final policies

Please provide or decide:

1. **Resolved:** Kamil Moskała and Filip Wnęk are joint controllers before a company exists.
2. **Resolved:** both joint controllers approved the listed addresses for publication.
3. **Resolved:** `support@crystal.design` is the shared privacy contact and both founders share responsibility.
4. **Deferred:** identify the company and transition process before a company takes over Crystal.
5. **Resolved:** the website, waitlist and newsletter are intended for people aged 16 or older.
6. **Resolved:** the waitlist remains active throughout development and rollout, with at least annual necessity reviews; newsletter contacts remain until withdrawal.
7. **Deferred:** select and document the email delivery provider before sending launch or newsletter messages; do not name one yet.
8. **Resolved for drafting:** optional product communications may include product news, articles and offers, subject to separate consent.
9. **Resolved:** Umami Cloud uses the EU region; analytics necessity is reviewed at least annually under the approved no-banner configuration.
10. **Resolved for drafting:** the current database has a Western Europe location hint without a confirmed EU jurisdiction restriction; this implementation detail is recorded internally and no EU-only claim is made publicly.

The current Privacy Policy and Terms of Service drafts contain no factual placeholders. Before each new product module launches, update both English documents from the internal processing map and add only the clauses supported by the real feature, data flow and commercial model.
