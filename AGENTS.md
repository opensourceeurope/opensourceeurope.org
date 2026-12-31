# AGENTS.md

Instructions for coding agents working on opensourceeurope.org. Humans can read it too.

## Stack

Astro (static output, TypeScript strict), content in `src/content/`, the documentation at `/docs/` built by Starlight from Markdown in `docs/`, Scaleway Serverless Functions for the contact form and the contribution requests under `functions/`, hosting on Scaleway Object Storage behind Edge Services (see Infrastructure). The repository also holds the OSE knowledge base: an OpenCrane index in `.opencrane/` served as an MCP server (`ose-knowledge-mcp` on PyPI), a Claude plugin in `plugins/ose-knowledge/`, the agent persona in `agent/`, a chat function in `functions/chat/` (its own `package.json`, Node 22) and the chat UI on the site (`/ask/` and the Ask panel). Target Node 22. Every workflow reads the exact version from `.node-version`, because `node-version: 22` takes whatever the runner has cached, and some runner images cache a version older than Astro accepts. This file, `DEVELOPMENT.md` and `dev-guide/` are the authority for how the site and the knowledge base are built.

## Commands

Copy `.env.example` to `.env` before `build` or `check`.

```bash
npm run dev        # dev server
npm run dev:chat       # MCP server and chat function locally, no site; needs uv and Ollama
npm run dev:function   # contact form function on port 8081, writes to test-results/outbox.jsonl; ignores SMTP_TOKEN unless DEV_ALLOW_SMTP=1
npm run dev:contribution-request   # contribution request function on port 8083, with a stand-in for Open Collective and test bank details
npm run build      # static build into dist/
npm run preview    # serves dist/ on port 4321
npm run build:function # bundles the contact form and contribution request functions
npm run check      # astro check
npm test           # Vitest unit tests
npm run test:e2e   # Playwright (builds and previews the site)
npm run licences   # licence check of installed packages, site and functions/chat
npm run audit      # npm audit of the site and functions/chat, with exceptions from audit-exceptions.json
npm ci --prefix functions/chat && npm run build --prefix functions/chat && npm test --prefix functions/chat   # chat function tests
scripts/knowledge/sync-agent.sh [--check]   # copies agent/ose-researcher.md into the plugin
scripts/knowledge/ensure-index.sh [--check] # regenerates or checks the committed index
scripts/knowledge/run-local.sh [--fresh]    # runs MCP server, chat function and page locally, needs uv and Ollama
uv run --with 'mcp<1.29' python tests/knowledge/eval_search.py   # checks that test questions return their expected pages
npx lhci autorun --config=lighthouserc.mobile.json   # Lighthouse budgets (also lighthouserc.desktop.json); build first
bash scripts/check-coauthors.sh <base> <head>   # agent co-author trailer check
bash scripts/test-harness.sh   # agent harness tests
```

Troubleshooting:

- After you change a content schema, the build can report stale entries. Delete `node_modules/.astro/data-store.json` and build again.
- `npx playwright test` starts its own function servers on ports 8081, 8082, and 8083. Stop any `npm run dev:function` or `npm run dev:contribution-request` first.
- In a worktree under `.worktrees/`, the build can fail with `Tsconfig not found astro/tsconfigs/strict`. The primary checkout's own `tsconfig.json` sits above the worktree, with no `node_modules` beside it. The same commit builds in a clone outside the repository folder.
- Outside CI, `npm run test:e2e` reuses any server that already answers on port 4321, even a preview of another worktree with an older build. Stop that preview first with `npx astro preview stop` in its folder.
- Two worktrees cannot run `npm run test:e2e` at the same time, because `playwright.config.ts` fixes ports 4321, 8081, 8082, and 8083. Find the owner with `lsof -nP -i :4321`. If another session's run holds the ports, wait for it to finish instead of stopping it. If only another session's idle preview holds 4321, run on another port without stopping it: `sed 's/4321/4341/g' playwright.config.ts > playwright.tmp.config.ts && npx playwright test -c playwright.tmp.config.ts; rm playwright.tmp.config.ts`.
- `lighthouserc.*.json` also fix port 4321, in `startServerCommand` and every URL. When another session's preview holds it, run Lighthouse from a copy of the config with `4321` replaced by another port, and delete the copy afterwards.
- `astro preview` allows one preview per folder. A preview you started on another port makes Playwright's own preview fail with `Another astro preview server is already running`. Stop it with `npx astro preview stop`.
- A pull request that changes `.opencrane/` conflicts with each weekly knowledge refresh that merges before it, and `milvus.db` cannot be merged by hand. Merge `main`, replace the generated files with `main`'s copies (`git rm -rfq --cached .opencrane/milvus.db; rm -rf .opencrane/milvus.db`, then `git checkout origin/main -- .opencrane/milvus.db .opencrane/embeddings.json .opencrane/chunks.json .opencrane/llmstxt`), then run the `llms` and `chunk` steps and `scripts/knowledge/ensure-index.sh` again and commit the result.
- From an agent session, `npm run test:e2e` can stop with `Process from config.webServer exited early`. With the agent variables set, `astro preview` moves to the background, and Playwright reads that as a stopped server. Run it as `env -u AI_AGENT -u CLAUDECODE -u CLAUDE_CODE_ENTRYPOINT npm run test:e2e`.

## Worktree rule

The primary checkout is read-only for edits, and nothing is committed to `main`. Every change happens in a worktree on its own branch and reaches `main` through a pull request.

```bash
.claude/scripts/worktree.sh new <topic>   # creates .worktrees/<topic>
```

`.claude/hooks/branch-guard.sh` denies edits in the primary checkout and on `main`. For Bash commands it denies clear mutations of the primary checkout (git commands that move HEAD, stage or pull, redirections, `sed -i`, `tee`, `cp` and `mv` into it) and, from any checkout, pushing to `main` or moving the `main` branch. Read-only commands pass, and a separate clone of the repository is never gated. It fails open on commands it cannot parse. Run `git config core.hooksPath .githooks` once per clone to enable the commit-msg hook.

## Quality gates

Before you hand off a change, these must pass (the commands are under Commands above): type check and build, unit tests, end-to-end tests, the accessibility scan on every route, the licence check, and `bash scripts/test-harness.sh`. When the change touches the pages, `public/` or the head, also run the Lighthouse budgets, which CI enforces at a score of 1.

Every review by a subagent gets the block from `.claude/skills/review-calibration/SKILL.md`. A change to documents that OSE issues, bank details, login, personal data, or legal text also passes `.claude/skills/dual-review/SKILL.md` before the pull request opens.

## Global constraints

- No HTML, CSS, JS or templates copied from the old WordPress site. It is a visual and behavioural reference only.
- No request to a third-party domain on page load. No cookies. The only browser storage is the consent choice.
- No jQuery, GSAP or Owl Carousel, and no library from a public CDN.
- Every animation respects `prefers-reduced-motion: reduce`. Content is fully visible without JavaScript.
- WCAG 2.1 AA is the floor: axe reports zero violations on every route.
- The canonical origin is `https://www.opensourceeurope.org`, set once as Astro `site`. `https://opensourceeurope.org` answers with a 301 to it. Routes end with a slash.
- Image paths under `/app/uploads/` and the favicon paths stay as they are.
- Page text, links, image references and SEO fields live in `src/content/`, never in components.
- Code is MIT, OSE content is CC-BY-4.0, Manrope is OFL-1.1, and third-party logos stay their owners' trademarks.
- GitHub Actions are pinned to commit SHAs with a version comment, and installed tools to versions (skill `github-actions-supply-chain-pinning`).

## Infrastructure

The site files are in the Scaleway bucket `opensourceeurope-site`, served at `https://www.opensourceeurope.org` by the Edge Services pipeline in front of it. Edge Services serves only subdomains, so the root domain `opensourceeurope.org` points to the n8n server, whose Caddy answers it with a 301 to `www`. That site block lives in `automation/infra/Caddyfile` of `opensourceeurope/community`, not here. The domain and its DNS are at OVH. A Scaleway zone holds a copy of the records that nothing keeps in sync. `dev-guide/deployment.md` lists the records and the open registrar move.

- Before you create, delete or change anything in the OSE Scaleway or OVH accounts, name the resource and its monthly price, and wait for an explicit yes. A choice of direction is not that yes.
- For Scaleway, read the official docs before you act: `https://www.scaleway.com/en/docs/llms.txt` lists every page as Markdown, from `github.com/scaleway/docs-content`. The `scw` CLI and what you remember can be out of date.

## AI policy

Agents are assistants, never co-authors. Never add a `Co-authored-by` trailer that names an agent, and add no agent attribution to commit messages. Disclose AI use with a `Generated-by:` line in the pull request. `.githooks/commit-msg`, `.claude/hooks/no-agent-coauthor.sh` and `scripts/check-coauthors.sh` enforce this.

## Knowledge base

Do not quietly undo these.

- **The agent persona lives in `agent/ose-researcher.md`.** `scripts/knowledge/sync-agent.sh` copies it into `plugins/ose-knowledge/agents/ose-researcher.md`, and CI fails when the two drift. Edit the source, then sync. Never edit the plugin copy. A `PostToolUse` hook in `.claude/settings.json` runs the sync after an edit to either file, in the checkout that holds the file. The `<!-- SOURCE-NOTE -->` block in the source is stripped from the copy.
- **The website chat, the plugin agent and the MCP skill have separate instructions.** The chat's system prompt is in `functions/chat/src/chat-rules.ts`, the agent is `agent/ose-researcher.md`, and `.opencrane/skills/ask-ose/SKILL.md` is the skill that `opencrane pack` puts into `ose-knowledge-mcp`. The chat page shows the sources itself, so the chat must not write URLs, and the other two must. When you add or remove a source in `.opencrane/config.yaml`, update all three. The top-level `skills` key in `config.yaml` lists the skills to pack, and a skill's folder must have the same name.
- **`.opencrane/embeddings.json` and `.opencrane/milvus.db` are committed build artifacts.** The index is regenerated only when the chunks change, by the knowledge refresh (`refresh.yml`) or by a pull request that edits `chunks.json` or the chunking config. Run `scripts/knowledge/ensure-index.sh` and commit both with the change. CI runs it with `--check` and fails a pull request that changed `chunks.json` without the index. Releases pack the committed `milvus.db`, so a release does no embedding. Do not add `opencrane embed` to the release path. `milvus.db` is a directory (Milvus Lite 3), so a script tests it with `-d` and deletes it with `rm -rf`.
- **opencrane is version-locked in `.opencrane/opencrane-version`.** Every call is `uvx opencrane@<that version>`, never a floating `latest`. To upgrade, edit that one file, delete `.opencrane/embeddings.json`, and run `scripts/knowledge/ensure-index.sh` in the same pull request. The script compares only the chunks, so without the deletion it keeps an index that the old version embedded. The `fetch` and `chunk` steps need the extra: `uvx opencrane[pipeline]@<version>`. The `embed`, `index`, `serve` and `pack` steps use the plain form.
- **`.opencrane/constraints.txt` caps the dependencies opencrane leaves unpinned.** It holds `transformers<5.17`: 5.17.0 removed a method the `nomic-embed-text-v1.5` remote code calls, and every search fails. Every opencrane install passes it (`uvx --constraints` in the scripts and workflows, `pip install -c` in `.opencrane/Dockerfile`), and the release copies it into the published package with `scripts/knowledge/cap-pack-deps.sh`, which also pins the package to `opencrane==<.opencrane/opencrane-version>` instead of the `opencrane>=` that `opencrane pack` writes. `knowledge-ci.yml` fails an install that skips it. The pinned opencrane declares the same cap, so the file is a second guard for now. To raise the cap, test the new version with `uvx --with 'transformers==X'` and a search, then edit the file. See `dev-guide/knowledge/knowledge-pipeline.md`.
- **The chat UI has a design system.** Read `dev-guide/knowledge/` before you change `/ask/` or the Ask panel. `scripts/knowledge/run-local.sh` starts `astro dev` for the `/ask/` page.
- **The knowledge refresh only commits content changes.** It commits as `fix:`, so release-please rolls the new content into the release pull request. It never deploys. Do not wire deploys back into it.
- **`/llms.txt`, `/llms-full.txt` and a Markdown copy of each docs page (`/docs/<path>.md`) are built at build time** from the content collections, the docs sidebar and `llms` in `site.yaml` (`src/lib/llms.ts`, `src/lib/llms-content.ts`). `docsMarkdown` in `src/lib/llms.ts` turns Starlight syntax into plain Markdown with the same rules as `.opencrane/extensions.py`. When you add Starlight syntax to a page, add the rule to both, and `tests/unit/llms.test.ts` fails on syntax that neither handles. The MCP version comes from `.release-please-manifest.json`. `deploy-site.yml` uploads these files with `charset=utf-8`.
- **The discovery files for AI agents are built under `/.well-known/`** by `src/lib/agent-discovery.ts`: `agent-skills/index.json` with the skill from `src/content/agent-skills/`, `ai-catalog.json` and `api-catalog`. They name the `uvx` package only. The hosted MCP endpoint stays unlisted, so the site has no MCP Server Card, which describes remote servers only. `deploy-site.yml` uploads `api-catalog` as `application/linkset+json`, and `robots.txt` declares the Content Signals. Lighthouse reports `Content-Signal` as an unknown directive, so both `lighthouserc.*.json` skip its `robots-txt` audit, and `tests/unit/robots.test.ts` checks `robots.txt` instead. `src/components/WebMcp.astro` registers the WebMCP tools `list_pages` and `ask_ose` on every page, with the texts from `webmcp` in `site.yaml`.
- **The chat function is in `functions/chat/`, with its own `package.json`.** Its tests run with `npm test --prefix functions/chat` after `npm ci --prefix functions/chat` and `npm run build --prefix functions/chat`.

## Documentation

Do not quietly undo these.

- **The docs moved from GitBook.** The pages in `docs/` replace `https://docs.opencollective.com/open-source-europe` and are now the source. Edit them here, not in GitBook.
- **Starlight changes two site-wide settings, and `astro.config.mjs` restores them.** Starlight sets `scopedStyleStrategy: 'where'` and turns on `prefetch` for the whole site. With `'where'`, the site's component styles lose to the global grid rules and the services rows stack. The `keepSiteDefaults` integration runs after Starlight, turns prefetch off and sets the strategy to `'class'`, which has the site's old specificity. Do not use `'attribute'`: Starlight's styles for child components such as its icons then match nothing. Keep the integration after `starlight()` in the integrations list.
- **The docs store nothing in the browser.** Starlight keeps the theme in `localStorage` and the sidebar state in `sessionStorage`. The overrides in `src/components/docs/` (`ThemeProvider`, `ThemeSelect`, `Sidebar`) and the `noSidebarStorage` Vite plugin in `astro.config.mjs` remove both. The docs have one dark theme, like the site. Do not use `syncKey` on Starlight tabs, because it also writes to `localStorage`.
- **Docs pages share the site's consent banner and legal links.** `src/components/docs/SkipLink.astro` renders the consent banner first in the body, then the Ask AI panel (⌘K opens it, not Starlight's search), and `Footer.astro` adds the legal links from `footer.legal` in `site.yaml`, so the "Privacy settings" button that the privacy policy promises is on every page. `Head.astro` adds the `js` class, the page's share image and the JSON-LD.
- **Every docs page is a tested route.** `tests/e2e/routes.ts` reads the sidebar from `docs.yaml`, so the quality and accessibility checks run on every page in the sidebar. `tests/unit/docs-content.test.ts` fails on a page missing from the sidebar, a missing description, an empty alt text, an empty link, a link to a docs page that does not exist, a link to a `.md` file, an application link to anywhere but `https://opencollective.com/europe/apply`, a file name that is not lower case with hyphens, a heading that starts with an emoji, and a body that does not start at `##` or skips a heading level.
- **Deploys fetch the full git history.** The docs show each page's "Last updated" date from git, so `deploy-site.yml` checks out with `fetch-depth: 0`. A shallow clone gives every page the date of the release commit. Starlight reads these dates only for files under `src/content/docs/`, so the `docsGitInfo` Vite plugin in `src/lib/docs-git-dates.mjs` reads them for `docs/`. It skips a commit that only moved a page, so a page keeps its date when it moves.
- **The writing rules are in `.claude/skills/writing-guidelines/`.** They apply to the docs, the site text, blog posts, pull request descriptions, and code comments. The humanize skill is the last pass after them. They use American spelling, "you" for the reader, "OSE" instead of "we", and the Oxford comma.
- **The Ask chat reads these files.** The `open-source-europe` source in `.opencrane/config.yaml` is a local source: the `llms` step reads `docs/` directly, `.md` and `.mdx` alike, and the preprocessors in `.opencrane/extensions.py` turn the Starlight syntax (asides, MDX imports, link cards) into plain Markdown. When you add Starlight syntax to a page, add a rule there too, and in `docsMarkdown` in `src/lib/llms.ts`. The `terms-of-hosting` source reads the Terms of Hosting from `src/content/legal/term-conditions.md`, and answers cite `https://www.opensourceeurope.org/term-conditions/`. Every other file in `src/content/legal/` must be in that source's `ignore_patterns`, and `tests/unit/knowledge-sources.test.ts` checks that. `refresh.yml` rebuilds the index every Saturday and on every push to `main` that changes the docs, the legal pages, `.opencrane/config.yaml`, or `extensions.py`. Answers from the docs cite `https://www.opensourceeurope.org/docs/...`. See `dev-guide/knowledge/knowledge-pipeline.md`.
- **The application steps in the docs follow the automation in `opensourceeurope/community`.** `docs/getting-started/how-to-apply/` describes the OSE form, the reminder and the closing of an unanswered application. Their timings come from `REMINDER_AFTER_MINUTES` and `ESCALATE_AFTER_MINUTES` in that repository's `automation/.env.example`, the form's questions from `automation/n8n/form-ose.json`, and which initiatives fit OSE from `automation/prompts/review.system.md`. Check them there before you change these pages, and update the pages when they change.

## Releases

Releases are cut by release-please. Do not tag by hand and do not bump a version by hand. The site, the MCP package on PyPI, the MCP container and the chat function release together under one `vX.Y.Z` tag.

- Conventional commits on `main` drive the version: `fix:` is a patch, `feat:` is a minor, `feat!:` or a `BREAKING CHANGE:` footer is a major.
- `docs:`, `chore:`, `ci:`, `refactor:` and `test:` commits do not cause a release.
- Use `fix:` or `feat:` when the pull request changes anything that a release publishes: the site, its pages, text, components or styles, the documentation (`docs/`), the knowledge base the chat answers from (`.opencrane/`, `agent/`) or the MCP server (`plugins/ose-knowledge/`). A correction is `fix:`, something new is `feat:`. Every release also publishes the MCP package and redeploys the chat function, even when they did not change.
- Use `chore:`, `ci:`, `test:` or `refactor:` for a change that publishes nothing, such as tooling, tests, workflows or the agent harness. `docs:` means the guides under `dev-guide/` that describe the code, not the published docs.
- `commitlint` fails a pull request whose commits are not conventional, because a wrong type silently skips the release.
- release-please keeps one release pull request open. It merges itself once CI is green, then the tag is created and the release workflow publishes to PyPI and deploys. To hold a release, mark that pull request as draft or turn off its auto-merge.
- Deploys happen only on a release. There is no preview environment for a pull request. Review the diff and CI.

release-please owns these files. Do not edit them by hand:

- `CHANGELOG.md` and `plugins/ose-knowledge/CHANGELOG.md` (a pointer to the root file).
- The `version` in `plugins/ose-knowledge/.claude-plugin/plugin.json` and `plugins/ose-knowledge/plugin.json`.
- The `ose-knowledge-mcp==` pin in `plugins/ose-knowledge/.mcp.json`, `plugins/ose-knowledge/mcp.json`, `src/content/pages/ask.yaml` and `docs/guides/ask-ose-from-your-ai-tools.md`. `scripts/knowledge/sync-mcp-version.sh` rewrites them on the release pull request. Contributors must not hand-edit the pin in `ask.yaml` or on that docs page.
- `.release-please-manifest.json`, the version state file. It is plain JSON and cannot hold comments.
- Git tags and GitHub Releases.

To change a version, land a conventional commit.

## Blog

- **The blog at `/blog/` is built with Starlight, like the docs.** `src/pages/blog/` renders the list and each post with `<StarlightPage>`, so the blog shares the docs layout, header, footer, consent banner and Ask panel. Its sidebar lists the posts, newest first.
- **The RSS feed at `/rss.xml` carries the full text of each post.** `src/lib/rss.ts` builds it without a dependency. Every page, the docs included, links to it with `<link rel="alternate">`, so feed readers and Bridgy Fed find it.
- **Posts carry microformats** (`h-entry`, `dt-published`, `e-content`) for Bridgy Fed and other IndieWeb tools. Keep them when you change the post page.
- **Discussion happens off the site.** A post with a `discussion` URL, the Open Collective update about it, ends with a link to comment there. The site loads no comment widget.
- `/llms.txt` lists the blog page, every post and the feed (`blogLinks` in `src/lib/llms-content.ts`). The blog is not in the knowledge index, so the Ask chat does not answer from it.

## Planned

- Pages built at build time from APIs.

## Editing content

The site text is in `src/content/`, one file per page or section. Open the file for the page you want to change and edit the text, links or image references there. Components hold no copy.

1. Start from a worktree: `.claude/scripts/worktree.sh new <topic>`.
2. Run `npm run dev` and check the page in the browser.
3. Commit on the topic branch and open a pull request. Add the `Generated-by:` line if an agent helped.

A change goes live only with a release. A change to site text is published, so use a `fix:` commit, or `feat:` for a new page or section. It cuts a release, and the release pull request merges itself when CI passes. See Releases above.

Where each page lives:

- Home: `src/content/pages/home.yaml`.
- Sections that several pages share (eligibility, funders, FAQ, the closing call to action): `src/content/shared/`.
- About: `src/content/pages/about.yaml`.
- Services: `src/content/pages/services.yaml`. Each service page, and its row on the services page: `src/content/services/<slug>.yaml`. The file name is the last part of the page's path.
- How to join: `src/content/pages/how-to-join.yaml`.
- Legal pages: `src/content/legal/<slug>.md`, one Markdown file per page. The file name is the page's path. The Ask chat also answers from `term-conditions.md`, so a change to it rebuilds the knowledge index after the merge. Add a new legal page to `ignore_patterns` of the `terms-of-hosting` source in `.opencrane/config.yaml`.
- The 404 page: `src/content/pages/404.yaml`.
- Contact, including the form labels and the messages it shows: `src/content/pages/contact.yaml`. The interest options there must match `INTEREST_OPTIONS` in `functions/contact/src/fields.ts`. Change both together, and redeploy the function. A unit test fails when they differ.
- Contribution requests (`/contribution-request/`) and their verification page (`/verify/`): `src/content/pages/contribution-request.yaml` and `verify.yaml`. `fee_percent` must match the fee for bank transfers in `docs/faq/general-faqs.md`. The text of the PDF is in `functions/contribution-request/src/pdf.ts`, because it must not change without the accountant. The design is in `dev-guide/specs/2026-12-23-contribution-request-design.md`.
- Brand assets page (`/brand/`): `src/content/pages/brand.yaml`. The logo files it offers for download are in `public/brand/`.
- Ask page (`/ask/`): `src/content/pages/ask.yaml`. The chat texts are under `chat` in `src/content/settings/site.yaml`.
- Blog posts (`/blog/`): `src/content/blog/<slug>.md`, one file per post. The file name is the last part of the URL. The front matter needs `title`, `description` and `date`. `draft: true` keeps a post out of the build and the feed. The blog texts, such as the discussion link, are under `blog` in `src/content/settings/site.yaml`.
- Documentation (`/docs/`): one Markdown file per page in `docs/`. The sidebar, the page title suffix, the "Contents" button label and the "Edit page" note, which docs pages and blog posts share, are in `src/content/settings/docs.yaml`. The docs use the site header from `site.yaml`. The skill in `.claude/skills/docs-authoring/` covers page format, preview and checks.
- Header, footer, navigation, the consent banner text, the site name and the organization details that search engines and AI tools read (`seo`): `src/content/settings/site.yaml`.
- Share images (Open Graph and X cards): the build draws one 1200×630 image per page at `/og/<path>.png` from the page's title and description (`src/lib/og.ts`, `src/lib/og-pages.ts`). The home page, the 404 page and any page without its own image use the generic `/og/default.png`. Its heading and the corner labels are under `share_image` in `site.yaml`. A page's `seo.ogImage` replaces its drawn image. The renderer reads the static Manrope TTFs in `src/assets/fonts/`, which `scripts/subset-font.sh` builds.
- The summary and the AI tools list in `/llms.txt`, and the example questions in `/.well-known/ai-catalog.json`: `llms` in `src/content/settings/site.yaml`. The page and docs lists build from the pages themselves.
- The agent skill at `/.well-known/agent-skills/open-source-europe/SKILL.md`: `src/content/agent-skills/open-source-europe/SKILL.md`. `{version}` becomes the MCP version.
- The descriptions of the WebMCP tools: `webmcp` in `src/content/settings/site.yaml`.
- Uploaded images: `src/assets/uploads/` and `public/app/uploads/`. Theme images, such as backgrounds: `src/assets/theme/`.
