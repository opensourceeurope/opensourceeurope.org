---
name: dual-review
description: Use before you open or merge a pull request, or publish a text, that touches documents OSE issues, bank details, login and permissions, personal data, or legal and privacy wording. That covers functions/contribution-request/, the verification page, functions/contact/, the logging and consent in functions/chat/, src/content/legal/, and docs pages about fees, payments or tax. Two fresh reviewers with one rubric must both pass. Fix and review again at most three rounds, then the user decides.
---

# Dual review

One reviewer finds only what they happen to look at. A miss in this scope can send a donor's money to the wrong account, publish personal data, or put a false sentence into a legal text. So two reviewers get the same rubric, neither sees the other's verdict, and both must pass.

This skill is adapted from the one in LeszyRun, which is based on `santa-method` from ECC (MIT, Ronald Skelton and Affaan Mustafa).

It runs in addition to the superpowers reviews and replaces none of them. For a branch in scope it is one more gate after the final review of the whole branch. For a legal text it is the only review gate before publication.

## In scope

Run it when the branch or the text touches any of these:

- Documents and money: `functions/contribution-request/`, the pages `/contribution-request/` and `/verify/`, bank details, amounts, document numbers, and verification codes.
- Access and personal data: login, sessions, permission checks, allowed origins, what `functions/contact/` and `functions/chat/` log or store, the consent banner, and bucket policies.
- Legal text: `src/content/legal/`, the fixed text of a document that OSE issues, and docs pages that state a fee, a tax rule, or a payment rule.

Everything else is out of scope, including changes to tests only. Tests, type check, and build run first. Dual review is for what they cannot see.

## Procedure

1. Pick the rubric for the domain. A branch can need both. Copy it word for word, and add the binding requirements from the branch's spec or plan under it.
2. Dispatch two reviewers in one message with identical prompts from the template. Use `general-purpose` subagents on the session's own model. Give both the same inputs: the spec or plan, the rubric, and the diff (`git diff {BASE}..{HEAD}` written to a file) or the full text. For code, append the block from the `review-calibration` skill. BLOCKING then means a Critical or Important finding under that block, and "Low confidence" items go to NON-BLOCKING. Never pass one reviewer's output to the other, and never include your own assessment.
3. Decide on the result. When both say `PASS`, record "dual review: pass, round {N}" in the plan. Otherwise merge the two lists of blocking issues and remove duplicates. Treat every issue as real unless you can show from the code or the text that it is wrong, and write down why.
4. Fix only the listed issues, with no refactoring and no other changes. Run the tests again.
5. Review again with two new reviewers. Do not tell them that it is a second round.
6. After three rounds without a double pass, stop. Bring the user the open issues in both reviewers' words. For a legal text, show a table with the current and the proposed wording.

An issue that only one reviewer found is not a tie. It is the blind spot that the second reviewer is there to catch.

## Reviewer prompt

```text
You are an independent reviewer. You have not seen any other review of this
change, and no other reviewer will see yours. Check every rubric line against
the change itself. A line passes only on evidence you found, and a clean change
passes.

## What was required
{SPEC_OR_PLAN, or "the text must say: ..."}

## Rubric
{RUBRIC, word for word, plus the binding requirements of the branch}

## Under review
{PATH_TO_DIFF or the full text}

You do not dispatch subagents. Read-only: do not change files or git state.

For each rubric line answer PASS, FAIL (cite file:line or the sentence, and the
concrete failure) or N/A. Then:

VERDICT: PASS | FAIL
BLOCKING: [each FAIL that must be fixed before this ships]
NON-BLOCKING: [suggestions, at most five]

VERDICT is PASS only when nothing is blocking.
```

## Rubric: documents, money, and access

- Bank details, legal text, document numbers, and dates come from the function or its configuration, never from the request. With a missing or invalid setting, nothing is issued.
- The server checks every permission at the moment of the action, against Open Collective, by a stable account ID. A name, slug, role, or ID sent by the browser is never trusted.
- An account name or a form field cannot place another account number, a web address, or a hidden character in a document, and cannot make one account look like another.
- Amounts are integer cents from parsing to the PDF. An ambiguous amount is refused, not guessed.
- Two requests at the same moment cannot get the same number, and cannot pass a limit together.
- A document number alone reveals nothing. An unknown number and a wrong code give the same answer.
- When Open Collective or the storage fails, the answer says so. A failure never reads as "genuine", "allowed", or "issued".
- No secret, token, code, or personal data reaches a log, a query string, browser storage, or an error message. An OAuth authorization code in the callback address is the one exception, and it is useless without the verifier.
- Login is protected against a forged callback, and a session expires.
- The bucket is private, and only the function reads it.
- The page inserts data as text, never as HTML.
- Every rule in this list that the change touches has a test that fails without it.

## Rubric: legal and privacy text

- Every factual statement about the system matches the code: what is stored, where, for how long, and who sees it. Quote the code for each claim you check.
- The legal basis for each use of data fits what the code does. Consent is named only where the code waits for it.
- The text promises no outcome that OSE or the system does not deliver.
- The text does not contradict the Terms of Hosting, the privacy policy, or the docs, and does not contradict itself.
- A document that asks for money is not called an invoice, shows no VAT amount, and promises no tax deduction.
- The seat, enterprise number, and names of the legal entity are the same everywhere.
- "Last updated" changes in every place that holds it.
- The wording follows the `writing-guidelines` skill, except where legal wording has to stay as it is.
