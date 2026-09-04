# Crystal legal-document maintenance

**Internal document — do not publish**<br />
**Last reviewed:** 4 September 2026

This document keeps the public Privacy Policy and Terms of Service accurate as Crystal grows. Public documents describe user-relevant facts and legal consequences. Implementation details, vendor configuration, and unresolved technical verification stay here.

## Public documents

Maintain these public source documents:

| Document                    | Purpose                       |
| --------------------------- | ----------------------------- |
| `src/app/(legal)/privacy/page.mdx` | Personal-data notice          |
| `src/app/(legal)/terms/page.mdx`   | Rules for electronic services |

Crystal is an English-language service offered globally and does not currently provide or specifically market a Polish-language product. The public legal documents are therefore maintained in English only. This is a documented product/legal risk decision: reassess whether a Polish version is required before specifically targeting Polish consumers or introducing a Polish-language service. Update the effective date only when a revised version is published.

## Current public scope

The published documents currently cover:

- the public Crystal website;
- the launch waitlist;
- the requested launch or access communication;
- an optional, separately chosen newsletter when enabled;
- website security and privacy-focused analytics; and
- messages and privacy requests sent to Crystal.

Do not publish clauses that imply the existence of accounts, payments, user uploads, collaborative workspaces, AI processing, integrations, or a registered Crystal company before those facts are true.

## Current internal processing map

| Activity                           | Data                                                                                                | Purpose                                                     | Current recipient/category                          | Retention rule                                                                                                          | Operational note                                                                                                                                         |
| ---------------------------------- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Waitlist                           | Normalised email and submission time                                                                | Manage interest and send launch/access communication        | Cloudflare-hosted database                          | While Crystal is developed and access is introduced; review necessity at least annually; earlier deletion on withdrawal | Current D1 database has a Western Europe location hint, not a confirmed EU jurisdiction restriction                                                      |
| Optional newsletter                | Email, consent timestamp, consent-text version, withdrawal status                                   | Send separately requested product news                      | No delivery provider selected                       | Until withdrawal; retain only a minimal suppression record where needed                                                 | Do not enable until consent evidence and unsubscribe handling exist                                                                                      |
| Website analytics                  | Page and campaign information, device/network information, approximate location, interaction events | Aggregate measurement and improvement                       | Umami Cloud EU account                              | Retain while necessary for active website measurement; review at least annually                                         | Cookie-free configuration; Do Not Track honoured; no identification; no form email in analytics events; no consent banner by documented product decision |
| Website delivery and protection    | Network, request, diagnostic, and security data                                                     | Deliver and secure the website, troubleshoot, prevent abuse | Cloudflare                                          | Provider/configuration period and no longer than operationally necessary, except incident evidence                      | Confirm actual log products and periods before making a fixed public promise                                                                             |
| Direct contact and rights requests | Sender address, message, request evidence, response                                                 | Respond and demonstrate compliance                          | Crystal operators and communications infrastructure | Until resolved and for the period reasonably needed to demonstrate compliance or handle claims                          | Shared contact: support@crystal.design                                                                                                                   |

## Public drafting rules

- Describe categories of data, purposes, legal bases, recipient categories, transfers, retention, choices, and consequences.
- Do not publish database names, binding names, location flags, script URLs, website IDs, event names, session-hash mechanics, source-code controls, or internal risk analysis.
- Name a vendor publicly only when it materially improves transparency or a dedicated provider list is introduced. Recipient categories remain acceptable where accurate.
- Do not say data remains in the EU unless the complete relevant data flow supports that statement.
- Do not say users accept a Privacy Policy. Present it as information; collect specific consent separately where consent is the legal basis.
- Do not broaden an existing consent by updating policy text.
- Keep optional marketing separate from the waitlist service.
- Use clear English consistent with the language of the website and service.

## Product-change triggers

Review both public documents before releasing any item below.

| Trigger                  | Privacy additions                                                                 | Terms additions                                                                              | Other work                                                      |
| ------------------------ | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Private beta             | Beta telemetry, feedback, test data, invitation records                           | Beta status, revocation, confidentiality only if needed, feedback, test-data warning         | Decide beta retention and support channel                       |
| Accounts                 | Identity, authentication, profile, workspace, account logs                        | Account creation, credentials, organisation authority, suspension, deletion                  | Account-deletion process and security review                    |
| User content or uploads  | Content categories, storage, sharing, moderation, deletion                        | Ownership, service licence, prohibited content, takedown, export, post-termination treatment | Content lifecycle and abuse process                             |
| AI features              | Inputs, outputs, feedback, model providers, retention, human review, training use | Input rights, output terms, limitations, prohibited/high-risk uses, training terms           | Vendor DPA, data-flow review, explicit training decision        |
| Paid plans               | Billing identity, transactions, fraud and tax records                             | Prices, taxes, renewals, cancellation, refunds, consumer digital-content rules               | Payment provider, invoicing, refund workflow                    |
| Integrations             | Imported data, permissions, external account identifiers                          | Authorisation, third-party responsibility, disconnection                                     | Per-integration data map and deletion behaviour                 |
| Team workspaces          | Membership, roles, activity and administrator controls                            | Workspace ownership, member authority, administrator rights                                  | Controller/processor role assessment                            |
| B2B customer data        | Controller/processor split and customer instructions                              | Business terms and order-form precedence                                                     | DPA, subprocessor list, security schedule                       |
| Public/community sharing | Public profile/content data and moderation records                                | Visibility, moderation, reporting and content licence                                        | Acceptable Use Policy and reporting process                     |
| Registered company       | New controller identity and transfer of existing records                          | New provider, assignment and company details                                                 | Notify affected people where required; assess existing consents |

## Launch checks

Before publishing the current documents:

- expose the English Privacy Policy and Terms of Service from the website;
- link the Privacy Policy next to the waitlist form and in the footer;
- make the Terms available before signup in a form the user can save or reproduce;
- make the signup action clearly indicate agreement to the Terms without combining it with newsletter consent;
- ensure the form text clearly limits the main signup to the waitlist and launch/access communication;
- keep any newsletter checkbox optional, separate, and unchecked;
- verify that support@crystal.design is monitored;
- ensure a request to leave the waitlist can be completed operationally;
- ensure each commercial email includes the required sender identity, postal address, and unsubscribe route; and
- record the version and publication date of each document.

## Review cadence

Review this register and the public documents:

- before every new data flow, vendor, feature, or materially different communication;
- when a controller, provider, processing location, or legal basis changes;
- after a material security or privacy incident;
- when applicable law or regulator guidance materially changes; and
- at least once every 12 months while the waitlist or analytics remain active.
