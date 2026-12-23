---
name: review-calibration
description: Use when you dispatch any code-review subagent in this repository (a superpowers task review, the final review of a branch, requesting-code-review, a dual-review reviewer) or review a diff yourself. Adds the evidence that each finding needs, a place for findings without it, the decisions of this repository as context, and the defects that are always findings here.
---

# Review calibration

A reviewer that is a language model fails mostly by reporting findings without evidence: a vague "consider X", a severity that is too high, or a defect that a caller already prevents. Each one costs a round of fixes. The block in this skill asks for evidence. It is adapted from the one in LeszyRun, which is based on `agents/code-reviewer.md` from ECC (MIT, Affaan Mustafa).

The block never tells a reviewer to drop a finding. A finding without evidence goes to a section of its own, and whoever dispatched the review decides on it.

When you fill in a reviewer template, paste the block word for word at the end of the prompt. When you review a diff yourself, hold your own findings to it.

## The block

```text
## Evidence calibration (opensourceeurope.org)

This adds to the format above. Keep every section it asks for.

### Evidence for each finding
For every Critical or Important finding give:
1. the exact file:line and the snippet;
2. the failure: the input or state, and the wrong outcome;
3. why the existing guards (a caller's validation, a schema, a conditional
   write, a test) do not prevent it. Trace at least one caller before you call
   input unvalidated.

A finding you believe in but cannot give all three for goes under
"### Low confidence" (add that section before your verdict), with what you
would need to confirm it. Do not drop it, and do not raise it to Important.

Fold repeats into one finding. If nothing survives, a review with no Critical
or Important findings is a valid result: approve it.

### Context: decided in AGENTS.md
These are decisions, not defects. A finding that touches one must show a
concrete failure, not a preference:
- a static Astro site, plain TypeScript, no UI framework;
- Scaleway Serverless Functions, whose settings live in the console;
- page text in src/content/, components without copy;
- no cookies, and no browser storage except the consent choice;
- one dark theme, and English only.

### Always a finding here (Important at least, cite the AGENTS.md rule)
- A request to a third-party domain on page load, or anything new in cookies,
  localStorage or sessionStorage.
- Page text, a link or an address hard-coded in a component.
- Personal data, a token or a verification code in a log or a query string.
- A function that answers an origin outside ALLOWED_ORIGINS, or reports success
  when its configuration is missing.
- User input or API data inserted with innerHTML or set:html.
- An accessibility failure at WCAG 2.1 AA: a control without a name, an error
  that is not tied to its field, a result that is not announced.
- A GitHub Action without a commit SHA, or an installed tool without a version.
- A new route missing from tests/e2e/routes.ts.
- A new Scaleway or OVH resource that the pull request does not name with its
  monthly price.
- A hand edit to a file that release-please owns.
- An agent named as co-author.
```
