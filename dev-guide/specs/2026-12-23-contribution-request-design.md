# Contribution Requests for donors

An admin of a Collective that Open Source Europe (OSE) hosts opens a page on opensourceeurope.org, enters a company and an amount, and downloads an official PDF that asks the company for a donation. The admin does this alone, at any time, as often as needed. The company scans a QR code on the PDF and sees on opensourceeurope.org that OSE issued it.

## Intent

A company that wants to donate by bank transfer often needs a document before its accounts payable team can pay. In December 2026 a company asked OSE for one before a donation to a hosted Collective. OSE does not invoice donations, and a Collective may not issue an invoice in the name of OSE. The OSE accountant approved a different document in October 2026, titled "Contribution Request". Today the OSE team has to make each one by hand.

A PDF with bank details is also a target for fraud. Someone can copy the layout, or take a real PDF and replace the IBAN. The company needs a way to check the document that does not depend on the PDF itself.

## Goals

The work is done when all of these are true:

- An admin of a Collective gets a Contribution Request without any action from the OSE team.
- Each document has its own number, for example `OSE-CR-2026-014`.
- Only an admin of an account that OSE hosts, or an admin of OSE, can issue a document for that account or for one of its Projects.
- The document says who issued it, and in which role.
- A company that scans the QR code sees the real recipient, amount, and bank details on opensourceeurope.org, and can open the original PDF.
- An AI agent can prepare the document for the admin, who only logs in and confirms.

## Non-goals

This work leaves these things out:

- Approval by OSE before a document goes out.
- Any change on Open Collective, such as a pending contribution.
- Matching the bank transfer to the document. OSE handles incoming transfers as it does today.
- Sending the document to the company. The admin sends it.
- Invoices, sponsorship agreements, donation receipts, and tax certificates.

## Anti-goals

The work fails, even when it runs, if any of these happen:

- Someone who is not an admin issues a document that the site reports as genuine.
- Issued documents carry bank details or legal text that an admin typed in.
- The number alone reveals which company was asked, or for how much.
- The document looks like an invoice or shows a VAT amount.

## Legal basis

These points were checked on 23 December 2026. The OSE accountant approved the text of the document that was drafted for a donor in December 2026, and this template uses that text.

- No official form was found. The searches found no EU or Belgian rule that defines a "donation request" or prescribes its content. "Contribution Request" is the name the OSE accountant proposed, with "Call for Funds" as the alternative.
- A payment is consideration for a service only when there is a legal relationship with reciprocal performance (Court of Justice, C-16/93 Tolsma, paragraph 14). A donation with nothing in return does not meet that test. The document therefore states that the company receives nothing in return, and the admin confirms it.
- Whoever enters VAT on an invoice owes that VAT (Directive 2006/112/EC, article 203). The document shows no VAT rate or amount.
- Article 2:20 of the Belgian Code of Companies and Associations lists what every document of a legal entity must show: its name, legal form, exact seat, enterprise number, "RPM" with the court, and its email address and website. Under article 2:22, a person who acts for the entity in a document without these details can be held liable for its commitments.
- The document is not a tax receipt. It makes no promise that the company can deduct the donation.

## Constraints

The design must hold to these rules, most of them from `AGENTS.md`:

- The site is static. Code that runs on request is a Scaleway Serverless Function, like `functions/contact/`.
- A page requests no third-party domain on load, sets no cookie, and stores nothing in the browser except the consent choice. The admin leaves for Open Collective only after they press the login button.
- Page text lives in `src/content/`, and every new page is a tested route that meets WCAG 2.1 AA.
- Before anyone creates the function or the bucket in the OSE Scaleway account, the resource and its monthly price go to the OSE maintainers, who must say yes.
- Edge Services logs the address of each page request. Donor details and verification codes must not appear in a query string.

## Approaches

Three approaches differ in what connects the document to the donation:

1. The document stands alone, with its own number. The admin issues it without a step by the company or by OSE. Open Collective knows nothing about it.
2. The function also creates a pending contribution on Open Collective. Only a host admin can create one, so the function would hold a token with host rights. A leaked token would be dangerous, and each unused document would leave an entry to clean up.
3. The company first starts a bank transfer on Open Collective, and the document uses that contribution number. The admin cannot issue anything alone.

OSE picked option 1, because the tool only has to issue a document that can be verified.

## Design

The design has a page that issues documents, a page that verifies them, one function, and one private bucket.

### Who can issue

The admin logs in with their Open Collective account through OAuth, with no scopes. The API source shows that such a token still returns the logged-in account. The list of admins of a Collective is public, so the function needs no other permission. This login has to be tested with a real OAuth application before launch, because the rest depends on it.

The function checks at the moment of issue that the person has the `ADMIN` role, that the host is `europe`, and that the account is approved and not archived, frozen, or suspended. Collectives, Funds, and Projects qualify. Events do not.

OSE approves a Collective, but not the names of its Projects, so a Project could carry the name of another Collective. The document and the verification page therefore always name both: "{PROJECT_NAME}, a project of {COLLECTIVE_NAME}". For a Project, the function checks the Collective too. Open Collective lists the admins of a Collective as admins of its Projects.

An admin of the `europe` account can issue a document for any account that qualifies. The document names the person who issued it, their Open Collective profile, and whether they acted as an admin of the account or of OSE. It names the account by its address, because a Project could be called "Open Source Europe". The role stands before the name, and a profile name that contains the name of OSE is refused, because people choose that name themselves.

### The issuing page

The page is `/contribution-request/`:

```text
Request a contribution

[ Log in with Open Collective ]

Collective or project [ Example Collective               v ]
Company name          [ Example GmbH                      ]
Company address       [ Street 1, 10115 Berlin, Germany   ]
Company reference     [ PO-4711                (optional) ]
Contribution number   [ 1234567                (optional) ]
Amount in EUR         [ 3,300.00                          ]
                      After the OSE fee, the Collective
                      receives about EUR 2,970.00.

[ ] The company gets nothing in return for this donation.

[ Issue the document ]
```

After the admin issues the document, the page shows its number, a download button, and the verification link. It also lists the documents of the chosen Collective, so that any of its admins can download one again or cancel it. An admin cannot edit an issued document. To correct one, they cancel it and issue another.

An admin could type a false IBAN into the company address, and a genuine document would then show it. The function therefore refuses line breaks, hidden characters, web addresses, email addresses, long digit runs, and anything that looks like an IBAN in every text field. A company name such as "Example.com" stays allowed. The names of the account and its Collective pass the same check for IBANs and addresses before a document is issued. The contribution number accepts digits only. These checks also read the fields one after the other, and see through the letters O, I, and L in place of digits. They cannot find an account number with words between its parts, or a bare domain in an account name, and they know only the common domain endings. For those cases the PDF marks the company as entered by the Collective, OSE can block the Collective, and the verification page shows the real bank details.

The font covers Latin letters only, so the function asks for the Latin spelling of a name in another script. It leaves out emoji in the names of accounts.

The optional contribution number is for a company that already started a bank transfer on Open Collective. The fee note uses the rate for bank transfers from the OSE docs, which is 10 percent on 23 December 2026. It does not appear on the PDF.

### The document

The document is one A4 page in portrait, in English, with the same header, colors, and font as the certificate of fiscal hosting. It holds this content:

> Contribution Request
>
> No. {NUMBER}, issued on {DATE}
>
> Issued by an admin of opencollective.com/{SLUG}: {PERSON} (opencollective.com/{PERSON_SLUG}). For an OSE admin: Issued by the OSE team (opencollective.com/europe): {PERSON} (opencollective.com/{PERSON_SLUG})
>
> From: Open Collective Europe ASBL, operating the Open Source Europe programme, registered seat: Avenue Louise 500, box 205, 1050 Ixelles (Brussels), Belgium. Enterprise number (BCE/KBO): 0680.493.996, RPM {COURT}. home@opensourceeurope.org, www.opensourceeurope.org
>
> To (entered by the Collective): {COMPANY_NAME}, {COMPANY_ADDRESS}. Your reference: {COMPANY_REFERENCE}
>
> Contribution to: {COLLECTIVE_NAME}, opencollective.com/{SLUG}. For a Project: {PROJECT_NAME}, a project of {COLLECTIVE_NAME}, opencollective.com/{SLUG}
>
> Amount: EUR {AMOUNT} ({AMOUNT_IN_WORDS})
>
> Nature of the payment: This payment is a donation (a gratuitous contribution) to support the activities of {COLLECTIVE_NAME}, a collective fiscally hosted by Open Collective Europe ASBL. It is not consideration for any supply of goods or services, and therefore no VAT is charged. This document is not an invoice.
>
> Bank details: {ACCOUNT_HOLDER}, {IBAN}, {BIC}, {BANK}. Payment reference: {PAYMENT_REFERENCE}
>
> Check this document before you pay: scan the code or open https://www.opensourceeurope.org/verify/ and enter the number and the code {CODE}.

The payment reference is the slug of the Collective or Project and the document number, for example `example OSE-CR-2026-014`. When the admin gave a contribution number, it follows the document number. The function cannot check the contribution number, so it never stands alone. The document has no payment deadline and no signature. The bank details and the legal text come from the function's own configuration, never from the form.

### The number and the code

A number has the form `OSE-CR-{YEAR}-{SEQUENCE}`. The sequence starts at 1 each year and has at least three digits. `OSE-CR-2026-001` is reserved for the document that OSE prepares by hand for a donor. If that document goes out before this tool exists, it carries no QR code and the verification page does not know it. A number is never used twice. A number can be missing when issuing fails halfway.

Numbers follow each other, so anyone can guess one. Each document therefore also has a random code that nobody can guess. The QR code opens `/verify/#{NUMBER}/{CODE}`. The browser does not send the part after `#` to the server, so it stays out of the page logs.

### The verification page

The page is `/verify/`. It reads the number and the code from the address, or the reader types them in. It shows one of these results:

- With a valid number and code, the page shows the company, amount, issue date, payment reference, OSE bank details, and the person who issued it. It also shows the name and slug of the Collective from the issue date, and for a Project both names. It asks the reader to compare them with the PDF and offers the original PDF.
- For a canceled document, the page says so and asks the reader not to pay from it.
- When the Collective no longer passes the checks in [Who can issue](#who-can-issue), for example because it left OSE, is frozen, or is blocked by OSE, the page asks the reader to write to OSE before they pay.
- After OSE changes its bank account, the page says that an older document has outdated bank details, and asks the reader to request a new one. It shows bank details only for a document that is safe to pay from.
- When Open Collective does not answer, the page says that it could not check the Collective, and asks the reader to try again before they pay.
- With a number but no valid code, the page says only that it cannot confirm the document. It does not say whether the number exists.

A forged PDF can carry a QR code to a copy of the site. The PDF and a new docs page tell the reader to check that the address starts with `https://www.opensourceeurope.org/`.

### Agents

An agent builds a link to `/contribution-request/` with the form values after the `#`. The admin opens the link, logs in, checks the values, and issues the document. The agent needs no token and never acts as the admin. The page never issues a document just because someone opened a link.

The agent skill in `src/content/agent-skills/` and a page in `docs/` describe the link format, so an agent can find it through `/llms.txt`.

### The function and the bucket

The function is `functions/contribution-request/`, on Node 22, built and tested like `functions/contact/`. It handles the login, issues, lists, and cancels documents, and answers the verification page.

A new private bucket holds each PDF and a record of it. The record has the form values, the code, the status, the bank details used, the ID of the Collective, and the Open Collective account that issued it. The ID stays the same when a Collective changes its name or slug. Only the function reads the bucket. The bucket for certificates is public, so shared code must not carry that setting over.

An admin of the `europe` account logs in on the same page and can list, issue, and cancel the documents of any Collective. They can also block a Collective from issuing, for example when an admin account is taken over. A block on a Collective covers its Projects.

The function allows five documents per admin per day, counted in Brussels time. A canceled document still counts.

The certificate design on the branch `derberg/find-adrian-certificate-session` needs the same PDF drawing, numbering, and QR code. Whichever is built first puts them where the other can use them.

### Privacy

The records hold company names and addresses, and the Open Collective account of the admin. The privacy policy gets a section about both pages. The function does not write form values or codes to its logs.

## Decisions left to the builder

These choices do not change what gets built, so the builder makes them:

- The PDF library, and how the function shares code with the certificates.
- How two requests at the same moment are kept from getting the same number.
- How the login keeps the form values without browser storage, for example with a popup window, and how the function protects the login against a forged callback.
- The length of the code and the limit on verification attempts.
- The exact limits on field lengths, and the pattern that detects an IBAN.

## Open before launch

The build can start without these answers, but the launch needs them:

- The accountant confirms how long OSE must keep the records. The text of the document and the court after "RPM" are approved.
- The Terms of Hosting, the privacy policy, and the contact page say "1050 Brussels", and the approved document says "1050 Ixelles (Brussels)". OSE decides whether to change the pages.
- The approved draft had three lines that this template leaves out: a contact person, a payment date, and "Bank charges: Borne by the sender (SHA)". The last one contradicts itself, because SHA means that both sides pay their own charges.
- OSE decides whether a Contribution Request is an "official solicitation of contributions" under section 3 of the Terms of Hosting, which asks for a written notice 60 days earlier and a Service Agreement.
- An OSE maintainer confirms the account holder, IBAN, BIC, and bank. The source is the payment instructions that Open Collective sends to donors.
- The OSE maintainers approve the monthly price of the function and the bucket.
- Someone with access to the `europe` account registers the OAuth application on Open Collective.

## Sources and references

The design builds on these sources:

- The accountant's description of the document, in the OSE helpdesk thread of 27 October 2026.
- The draft of a Contribution Request from 9 December 2026, which the accountant approved.
- `dev-guide/specs/2026-12-15-collective-certificates-design.md` on the branch `derberg/find-adrian-certificate-session`.
- The [Tolsma judgment](https://lagen.nu/celex/61993CJ0016), paragraph 14.
- [Directive 2006/112/EC, article 203](https://www.legislation.gov.uk/eudr/2006/112/article/203), read as a search summary because EUR-Lex did not answer.
- The [text of the Belgian Code of Companies and Associations](https://ibr-ire.be/docs/default-source/fr/Documents/actualites/nouveau-CSA/Nouveau-CSA-compilation-textes.pdf), articles 2:20 and 2:22, in the compilation by the Belgian institute of auditors.
- The [Open Collective OAuth documentation](https://documentation.opencollective.com/development/oauth) and the source of `opencollective/opencollective-api`: `loggedInAccount` in `server/graphql/v2/query/index.ts` and `createPendingOrder` in `server/graphql/v2/mutation/OrderMutations.ts`.
