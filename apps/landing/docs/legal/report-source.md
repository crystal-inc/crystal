# Research source record: Crystal landing legal baseline

**Research date:** 3–4 September 2026<br />
**Research question:** What public legal documents, consent UX and operational controls are needed for the current Crystal landing, waitlist and planned newsletter when serving the EU/Poland and the US, and what can be learned from comparable products?<br />
**Status:** canonical research notes supporting `landing-legal-research.md`

## Scope and assumptions

- Current product surface: public landing, waitlist email capture, Cloudflare D1, Umami Cloud analytics.
- Planned near-term surface: an optional newsletter checkbox and email delivery provider not yet selected.
- Target markets: EU and US, with the product primarily aimed at the US.
- The current D1 database uses a Western Europe location hint, not a confirmed EU jurisdiction restriction; public documents do not claim EU-only storage.
- Confirmed after the first report: no company exists yet; Kamil Moskała and Filip Wnęk operate Crystal as joint controllers and approved their listed contact details for publication.
- Confirmed current decisions: global minimum age of 16, Polish governing law, purpose-based retention criteria, and Umami Cloud in its EU account region under the accepted no-banner risk decision.
- Deferred until needed: the email delivery provider, future company, and final commercial model. These are not described as current facts.
- This is product/legal research, not a substituted opinion from qualified EU/US counsel.

## Repository evidence inspected

| Evidence                                             | Finding                                                                                                                                                        |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/components/waitlist.tsx`                        | Only email is submitted; the copy promises a notification when Crystal opens; no checkbox or legal links                                                       |
| waitlist API/server code                             | Email is validated and normalized before D1 insertion                                                                                                          |
| `db/migrations/0001_create_waitlist_subscribers.sql` | Stores `id`, unique `email`, and `created_at`; no newsletter consent or withdrawal evidence                                                                    |
| `wrangler.jsonc` and `CLOUDFLARE.md`                 | D1 is named `crystal-waitlist`; docs describe Western Europe creation, but configuration does not establish `jurisdiction=eu`                                  |
| Umami component/config and event helper              | Production-only script; DNT honored; hash excluded; search string not excluded; no identify call; CTA placement and signup-success events do not contain email |

## Primary-source ledger

### EU and Poland

| Source                                                                                                                                                                                             | Supports                                                                                                                                                  |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [GDPR consolidated text, Articles 3, 5, 6, 7, 13](https://eur-lex.europa.eu/legal-content/EN/TXT/?qid=1637056463342&uri=CELEX%3A32016R0679)                                                        | Territorial scope, principles, legal bases, consent conditions and information duties                                                                     |
| [EDPB Guidelines 05/2020 on consent](https://www.edpb.europa.eu/documents/guideline/guidelines-052020-on-consent-under-regulation-2016679_en)                                                      | Freely given, specific, informed, affirmative, granular and withdrawable consent                                                                          |
| [EDPB Guidelines 2/2023 on Article 5(3) ePrivacy Directive](https://www.edpb.europa.eu/system/files/documents/2024-10/edpb_guidelines_202302_technical_scope_art_53_eprivacydirective_v2_en_0.pdf) | Terminal-equipment rule is broader than cookies; JavaScript/browser-generated information and IP-only flows may be in scope; exemptions are case-specific |
| [Polish Electronic Communications Law, Articles 398–399](https://eli.gov.pl/api/acts/DU/2024/1221/text/T/D20241221L.pdf)                                                                           | Prior consent for commercial information/direct marketing by electronic communication; terminal storage/access rule and strict-necessity exemption        |
| [Polish Act on Providing Services by Electronic Means, Articles 5, 8 and 18](https://eli.gov.pl/api/acts/DU/2024/1513/text.html)                                                                   | Provider identity/contact disclosure, service regulations and permitted processing of an electronic address                                               |
| [UODO consent-evidence decision](https://uodo.gov.pl/decyzje/DKN.5112.5.2021)                                                                                                                      | Controller must be able to demonstrate the circumstances and content of consent                                                                           |
| [UODO site privacy information](https://sdt.uodo.gov.pl/pl/1/255)                                                                                                                                  | Regulatory-practice example of Plausible described as cookie-free/no-personal-data analytics without a banner                                             |

### Vendors and infrastructure

| Source                                                                                                                                                                  | Supports                                                                                          |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| [Umami FAQ](https://docs.umami.is/docs/faq)                                                                                                                             | Vendor privacy claims: no cookies, fingerprinting or personal data by default                     |
| [Umami metric definitions](https://docs.umami.is/docs/metric-definitions)                                                                                               | URL/search parameters, referrer, device and location-related metrics                              |
| [Umami sessions](https://docs.umami.is/docs/sessions)                                                                                                                   | Session hash inputs include IP, user agent, website ID and rotating salt                          |
| [Umami Cloud FAQ](https://docs.umami.is/docs/cloud/faq)                                                                                                                 | EU and US cloud regions                                                                           |
| [Umami DPA](https://umami.is/umami-dpa.pdf)                                                                                                                             | Processor terms and international-transfer clauses                                                |
| [Cloudflare D1 data location](https://developers.cloudflare.com/d1/configuration/data-location/)                                                                        | Difference between location hint and jurisdiction restriction; jurisdiction is creation-time only |
| [Cloudflare D1 data security](https://developers.cloudflare.com/d1/reference/data-security/)                                                                            | Encryption at rest and in transit                                                                 |
| [Cloudflare Customer DPA](https://www.cloudflare.com/resources/assets/slt3lc6tev37/1M1j5uuFDuLTYiZJJDPBag/bca17eba6b088462dcd1ad928253f5c3/cloudflare-customer-dpa.pdf) | Processor and data-transfer terms                                                                 |

### United States

| Source                                                                                                                                               | Supports                                                                                                                                      |
| ---------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| [FTC CAN-SPAM compliance guide](https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business)                              | Commercial-message scope, headers/subjects, ad disclosure, postal address, unsubscribe, ten-business-day fulfilment and sender responsibility |
| [California AG CalOPPA explanation](https://oag.ca.gov/news/press-releases/attorney-general-kamala-d-harris-launches-new-tool-help-consumers-report) | Worldwide operators collecting email from California consumers; policy content and tracking disclosures                                       |
| [California AG tracking-disclosure guide](https://oag.ca.gov/sites/all/files/agweb/pdfs/cybersecurity/making_your_privacy_practices_public.pdf)      | DNT/other mechanism and third-party tracking transparency                                                                                     |
| [CPPA FAQ](https://cppa.ca.gov/faq)                                                                                                                  | Current CCPA applicability tests and $26.625m revenue threshold effective 2025                                                                |
| [Colorado AG CPA enforcement summary](https://coag.gov/press-releases/attorney-general-phil-weiser-launches-enforcement-of-colorado-privacy-act/)    | Colorado targeting and 100,000/25,000-plus-sale-benefit thresholds                                                                            |
| [Oregon DOJ business FAQ](https://www.doj.state.or.us/consumer-protection/for-businesses/privacy-law-faqs-for-businesses/)                           | Oregon 100,000 or 25,000-plus-25%-sale-revenue thresholds and notice expectations                                                             |
| [FTC privacy and security guidance](https://www.ftc.gov/business-guidance/privacy-security)                                                          | Accuracy of privacy promises and Section 5 unfair/deceptive practices                                                                         |
| [FTC COPPA rule page](https://www.ftc.gov/legal-library/browse/rules/childrens-online-privacy-protection-rule-coppa)                                 | Under-13 directed-service and actual-knowledge triggers                                                                                       |

### Comparators — first-party policies

| Product        | Sources reviewed                                                                                                                                                                                                                  | Relevant pattern                                                                                                                                               |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Opacity / Zoah | [old Opacity homepage](https://opacity.com/) and [Privacy URL](https://opacity.com/privacy), both now redirecting to Zoah                                                                                                         | Optional product-updates checkbox separate from waitlist; redirects confirm that Opacity is now presented as Zoah, making rebrand consistency the main caution |
| Paper          | [Legal hub](https://paper.design/legal), [Privacy](https://paper.design/legal/privacy), [Terms](https://paper.design/legal/tos), [DPA](https://paper.design/legal/dpa), [subprocessors](https://paper.design/legal/subprocessors) | Mature separation of consumer notice, contract, processor contract and vendor transparency                                                                     |
| Pen            | [Privacy](https://www.pen.dev/privacy-policy), [Terms](https://www.pen.dev/terms-of-use), [EULA](https://www.pen.dev/eula)                                                                                                        | Detailed global legal bases/data map/retention; separate web-service and installed-software contracts                                                          |
| Lovable        | [Privacy](https://lovable.dev/privacy), [Terms](https://lovable.dev/terms), [DPA](https://lovable.dev/data-processing-agreement), [subprocessors](https://lovable.dev/subprocessors)                                              | Mature global and enterprise legal stack; deliberately beyond MVP needs                                                                                        |

## Gap matrix after first research pass

| Question                                           | Status                            | Resolution / remaining gap                                                                                                                                   |
| -------------------------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Is a Privacy Policy needed now?                    | Resolved                          | Yes: GDPR information duties if applicable; CalOPPA is an independent US reason when California email addresses are collected                                |
| Is a full SaaS ToS needed now?                     | Resolved                          | No. Current flows do not justify fictional account/payment/product provisions                                                                                |
| Is a Polish electronic-services regulation needed? | Resolved                          | Yes. Both providers operate from Poland, and the modular Terms include the required current electronic-service rules                                         |
| Can waitlist signup happen without a checkbox?     | Resolved with drafting dependency | Yes if the action clearly requests only the launch notification and the notice is linked; separate broader marketing consent                                 |
| Should newsletter consent be separate?             | Resolved                          | Yes, optional and unchecked; best global design even though federal CAN-SPAM is opt-out based                                                                |
| Can Umami run banner-free with zero legal risk?    | Resolved negatively               | No categorical guarantee. Vendor cookie-free claims do not decide ePrivacy/PKE scope; architecture or counsel/risk decision required                         |
| Is D1 guaranteed EU-only?                          | Open operational verification     | Repository shows a Western Europe intention, not proof of an EU jurisdiction restriction                                                                     |
| Which US comprehensive state laws apply now?       | Open factual/threshold monitoring | Likely below major thresholds, but revenue, volume, entity and selling/sharing practices are unknown; CalOPPA remains relevant without those thresholds      |
| Can current policies be drafted accurately?        | Resolved                          | Current facts are reflected in English drafts for the English-language global service; inactive providers and product features are not presented as existing |

## Follow-up research findings

The second pass focused on issues that materially changed the product recommendation:

1. **US target market:** CAN-SPAM is less strict about initial opt-in than EU law, but imposes message-level requirements including a physical address and functioning opt-out. A global EU-style opt-in remains compatible and operationally simpler.
2. **California:** CalOPPA makes a privacy policy an immediate US baseline even if Crystal is far below CCPA thresholds.
3. **Entity location:** EU establishment can make GDPR applicable to processing connected with that establishment regardless of a user's country. A future US entity does not automatically avoid GDPR when the product targets EU users.
4. **EU hosting:** Hosting in Europe is useful but neither sufficient for GDPR nor a substitute for US notices. The current D1 configuration must not be described as an EU-only guarantee until verified.
5. **No-banner analytics:** final EDPB guidance widens the relevant technical scope beyond cookies. The safest no-banner route is to avoid client-side analytics, while the current minimized Umami setup is a conscious residual-risk choice rather than a guaranteed exemption.
6. **Pre-company operation:** GDPR does not require the controller to be a company. A natural person can operate the waitlist, but must be identified. If Polish UŚUDE applies, Article 5 expressly requires the individual's name, place of residence/address and electronic addresses; an email alone is not the full public-information set.

## Synthesis and stopping decision

The evidence converges on a stable minimum: publish a precise Privacy Policy and modular Terms of Service, separate launch-notice signup from optional newsletter marketing, and implement operational proof and withdrawal controls. Crystal has chosen English-only documents for its English-language global service; the Polish-language question must be reassessed before specifically targeting Polish consumers. The Terms provide a durable core, while feature-specific account, payment, content, AI, integration, and business modules must be added only when those features exist.

Further broad searching would add more state-law and competitor examples without changing the current drafting architecture. Remaining vendor and product facts must be added when those flows become real, and an EU/US lawyer should review the documents before material product or commercial launch.
