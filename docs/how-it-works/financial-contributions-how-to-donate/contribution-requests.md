---
title: "Contribution requests"
description: "How a Collective admin gives a company an official document for a donation, and how the company checks it."
---

Some companies cannot pay a donation until they have a document for it. A contribution request is that document. It is a PDF from Open Source Europe (OSE) that asks a company for a donation to one Collective or project, and it holds the amount, the bank details, and the payment reference.

An admin of the Collective issues it on the [contribution request page](/contribution-request/). OSE does not have to approve it first.

:::caution
A contribution request is not an invoice, a receipt, or a tax certificate. Do not use it for sponsorship or for anything the company gets in return. Contact OSE at <home@opensourceeurope.org> before you agree to that.
:::

## Issue a contribution request

You need to be an admin of a Collective, a fund, or a project that OSE hosts. An admin of a Collective can also issue documents for its projects. The document then names both, as in "Docs, a project of Example Collective".

1. Open the [contribution request page](/contribution-request/) and log in with your Open Collective account.
2. Choose the Collective or project, then enter the company's name and address and the amount in euros.
3. Add the company's own reference, such as a purchase order number, if it gave you one.
4. If the company already started a bank transfer on Open Collective, enter its contribution number.
5. Confirm that the company gets nothing in return, and issue the document.
6. Download the PDF and send it to the company.

The document gets its own number, such as `OSE-CR-2026-014`, and shows your name, your Open Collective profile, and your role. You can issue five documents a day. OSE admins can also issue a document for any Collective that OSE hosts, and the document says so.

You cannot edit an issued document. To correct one, cancel it in the list on the same page and issue a new one. Canceling changes what the verification page says. It does not take back a PDF that you already sent, so tell the company too.

A contribution request adds nothing to your budget and creates no contribution on Open Collective. The OSE fee for bank transfers applies to the donation, as listed in the [general FAQ](/docs/faq/general-faqs/#how-much-does-it-cost).

## Check a contribution request

If you received a contribution request, check it before you pay:

1. Scan the QR code on the PDF, or open <https://www.opensourceeurope.org/verify/> and enter the document number and the verification code.
2. Check that the address in your browser starts with `https://www.opensourceeurope.org/`. A forged PDF can carry a code that opens a copy of the site.
3. Compare every detail on the page with your PDF, above all the account holder, the IBAN, and the amount. You can also download the original PDF there.
4. Use the payment reference exactly as the document shows it.

:::danger
Pay only when the heading on the page is "OSE issued this document" and every detail matches your PDF. With any other result, do not pay. Follow the instructions on the page, or write to <home@opensourceeurope.org>.
:::

## Prepare the form with an AI agent

An AI agent can fill in the form for you. It builds a link, and you open the link, log in, check the values, and issue the document. Opening a link never issues anything.

The link is `https://www.opensourceeurope.org/contribution-request/`, then `#`, then the values as `name=value` pairs with `&` between them. For example, this ending chooses a Collective and fills in the amount:

```text
#collective=example&amount=3300.00
```

The following table lists the values. Encode each one for a URL:

| Name | Value |
| --- | --- |
| `collective` | The last part of the Open Collective address of the Collective or project |
| `company` | The company's name |
| `address` | The company's address, on one line |
| `amount` | The amount in euros, such as `3300.00` |
| `reference` | Optional. The company's own reference |
| `contribution` | Optional. The number of a contribution that the company started on Open Collective |

The link cannot tick the box that says the company gets nothing in return. Only you can confirm that.
