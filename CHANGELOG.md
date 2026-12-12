## Unreleased

### Performance

- Performance: reduce work and memory use during mixed HTML, JSX, TSX, and Vue workspace scans by skipping component-tree checks and source reads that cannot affect diagnostics.
- Performance: reduce temporary allocations during workspace scans by using lighter component inspection and collecting rule timings only when requested.

## 2.2.0

### Feature

- Feature: report clickable non-interactive elements missing interactive semantics, a keyboard handler, or keyboard focusability (ZMD023).
- Feature: review nested interactive controls in source and supported configured-page composition (ZMD024), with related containing-control locations.
- Feature: check static ARIA label and description references for missing ID targets in completely resolved configured pages (ZMD025).
- Feature: check static active-descendant IDs and control targets of expanded widgets and selected tabs in completely resolved configured pages (ZMD025).
- Feature: report missing `aria-checked` on custom checkboxes, switches, and checkable menu items in HTML, JSX/TSX, and Vue templates (ZMD026).
- Feature: report missing `aria-controls` when source shows a combobox is open (ZMD027).
- Feature: report controls in the Tab order that are hidden from assistive technology by `aria-hidden="true"` (ZMD028).
- Feature: report unknown `aria-*` attribute names, including misspellings (ZMD029).
- Feature: report statically known `role` values that use abstract roles, lack a recognized concrete role, or override a supported native element with a role it cannot use (ZMD030).
- Feature: report unsupported role-specific ARIA attributes for supported explicit roles and resolved native roles (ZMD031).
- Feature: report custom ARIA toggles, tabs, and options whose names are missing in supported source (ZMD032).
- Feature: report invalid literal HTML `autocomplete` tokens on form controls and supported React and Vue wrappers (ZMD033).
- Feature: report missing accessible names on native and ARIA dialogs that are open in supported source (ZMD034).
- Feature: warn when supported React components reveal content on pointer hover without a keyboard path (ZMD035).
- Feature: report `aria-activedescendant` on elements that source shows cannot receive focus (ZMD036).
- Feature: report custom listbox popups that open without options in supported source or resolved pages, including React focus handlers linked to popups across local components (ZMD037).
- Feature: report empty listboxes inside open dialogs, including pickers opened by a button without an ARIA link to the listbox (ZMD037).
- Feature: detect an empty listbox after filtering in supported Lit dialogs and imported picker components (ZMD037).
- Feature: report viewport declarations that disable user scaling or cap zoom below 200% in supported source markup (ZMD038).
- Feature: report custom tabs and options with the wrong ARIA parent in supported source and resolved pages (ZMD039).
- Feature: report independent buttons and links inside exposed listboxes, including popups that already contain valid options (ZMD040).
- Feature: resolve simple local React wrappers with forwarded props and literal `as` tags for element-level checks, preserving call-site diagnostic locations.

### Bugfix

- Bugfix: exclude CSS-hidden dialog controls from the Tab-order check when applicable stylesheet rules establish that the controls are hidden.
- Bugfix: exclude CSS-hidden controls with unresolved IDs when their known document ancestry rules out visibility overrides (ZMD028).
- Bugfix: honor explicitly disabled cross-component analysis when producing composed-page diagnostics.
- Bugfix: avoid missing-alt warnings on JSX images whose unresolved spread may provide the alt attribute; check supported local wrapper usages instead.
- Bugfix: apply default rule settings during cross-component analysis, honor explicitly disabled rules, and preserve configured diagnostic severity.
- Bugfix: avoid cross-component duplicate-ID reports that combine independent test renders, alternative returns, conditional output, fallback props, or unproven named exports.
- Bugfix: recognize matching JSX template and identifier expressions in form-control IDs and labels without confusing separate render scopes or unrelated expressions.
- Bugfix: recognize named React and Vue host HTML pages as app shells while retaining element-level and duplicate-main checks.
- Bugfix: provide CLI help and version output, reject unknown options and invalid depth values, and report unmatched file patterns as invocation errors instead of successful empty checks.

## 2.1.0

### Feature

- Feature: expose canonical file diagnostics without composing pages, allowing editor and CLI integrations to avoid unnecessary page analysis when route context is not needed.

## 2.0.3

### Performance

- Performance: defer TypeScript compiler loading during standalone analysis to reduce memory use while preserving module and configuration handling.

## 2.0.2

### Bugfix

- Bugfix: ignore directive-looking text in HTML raw-text elements and attribute values so it cannot suppress real findings.

- Bugfix: recognize directly referenced hidden labels without treating hidden descendants of visible labels as accessible names.

- Bugfix: accept grandfathered language tags and reject repeated language extension singletons when validating document language attributes.

## 2.0.1

### Security

- Security: restrict CLI custom-rule entry files to the project's custom-rules directory, blocking symlink escapes while accepting equivalent filesystem path aliases.
- Security: provide verifiable Sigstore signatures for GitHub release downloads.
- Security: prevent crafted script URLs and component import paths from causing excessive processing during framework detection and component resolution.

### Docs

- Docs: add contribution guidance, community conduct and private security reporting policies, bug and feature request forms, and a pull request checklist.

## 2.0.0

### Breaking

- Breaking: require Node.js 22.17 or newer for built-in file discovery.

### Security

- Security: remove the runtime glob dependency chain from CLI and cross-component discovery, and update vulnerable development dependencies.

## 1.4.4

### Bugfix

- Bugfix: ignore imported stylesheets and other non-code assets during cross-component dependency analysis instead of reporting parser errors for them.

### Docs

- Docs: remove private project-board links from the public integration contract.

## 1.4.3

### Chore

- Chore: verify packed and published package metadata against the tracked MIT license during Core release.
- Chore: remove the unused esbuild declaration and obsolete Jest configuration from the development toolchain.
- Chore: standardize the package on the tracked MIT license and owner-approved copyright notice.

## 1.4.2

### Bugfix

- Bugfix: restore the npm repository link to the public Core source and publish from that mirror with OIDC provenance.

## 1.4.1

### Chore

- Chore: point the npm repository link at the monorepo so OIDC trusted publishing matches the publisher-bound repository.

## 1.4.0

### Feature

- Feature: add deterministic `zemdomu graph` and `zemdomu inspect <page> --entry <file>` views for component trees, semantic facts, source paths, and explicit unknown analysis boundaries.

### Chore

- Chore: publish the exact verified npm tarball with matching changelog notes, public tag, and non-draft GitHub release through fail-closed release automation.
- Chore: move React to development-only fixtures and remove unused React DOM and legacy Babel 6 typings from the installed production graph.

### Bugfix

- Bugfix: make CLI and component discovery deterministic across path separators while excluding hidden files, dependencies, directories, and symlink traversal.

### Security

- Security: add a fail-closed public-repository policy and mirror gate that reject unapproved Markdown, internal agent material, local credentials, and secret-shaped content before publication.

### Docs

- Docs: improve npm discovery with complete package links, an immediate `npx` quick start with real diagnostic output, and a dated comparison of complementary accessibility tools.

## 1.3.21

### Bugfix

- Bugfix: include TypeScript as a runtime dependency so clean package installs can load project and dependency analysis without a missing-module error.
- Bugfix: reduce real-world false positives by preserving HTML ancestry across void and mismatched elements; distinguishing native JSX tags from custom components; accepting valid ARIA shorthand, title-based names, prop and Vue attribute forwarding, composed root list items, conditional Vue IDs, hidden decorative images, and intentional icon markup; and recognizing Next.js metadata and deferred page landmarks.
- Bugfix: accept explicitly named icon-only links and buttons without requiring a redundant accessible name on their child SVG.
- Bugfix: report exact HTML element and attribute locations, expose absolute diagnostic offsets, and rebase Vue template findings to full-document positions so repeated violations and quick fixes target the correct source.
- Bugfix: support valid implicit form labels and avoid label false positives for hidden inputs, named image inputs, and named submit, reset, and button inputs.
- Bugfix: allow heading rank decreases that close subsections in both local and cross-component heading-order analysis.
- Bugfix: isolate component resolution, tsconfig aliases, and caches per project root so multiple workspace roots cannot contaminate one another.
- Bugfix: recognize non-empty nested inline content, require document titles to appear inside `<head>`, report every extra `<main>`, detect JSX/TSX `tabIndex`, and anchor JSX attribute diagnostics to the exact attribute.

### Feature

- Feature: run duplicate-H1, main-landmark, heading-order, section-heading, and duplicate-ID rules across resolved React and Vue page composition; preserve component-instance provenance; suppress conditional or unresolved ambiguity; and add the opt-in advisory `requirePageH1` rule (ZMD022).
- Feature: add canonical `zemdomu check --format pretty|json|sarif` output with deterministic JSON, documented exit codes, and SARIF 2.1.0 related-location and semantic-context mapping.
- Feature: add page-aware canonical diagnostics with uniquely resolved page and component paths, composition-related locations, conservative suggestions and preferred edit locations, plus reusable readable terminal formatting.
- Feature: add a versioned page/document model with configured and opt-in React/Vue filesystem route adapters, nested component trees, and ordered heading, landmark, section, navigation, and document-ID facts with source/component provenance.
- Feature: infer single, unconditional React and Vue component outputs such as `<header>`, `<nav>`, `<main>`, and `<button>` with source-backed evidence paths and explicit inferred or unknown confidence states.
- Feature: expose a versioned, framework-neutral semantic graph contract for files, components, native rendered elements, imports, composition, semantic facts, page roots, provenance, and explicit unknown analysis boundaries.
- Feature: add deterministic `ProjectLinter.buildSemanticGraph()` output for supported React and Vue component projects, including source-backed imports and composition plus conservative alias, conditional, cycle, unresolved, dynamic, and depth-limit states.
- Feature: expose a versioned canonical diagnostic contract and JSON serializer with stable rule codes, severity, source locations, related context, suggestions, and semantic provenance metadata while preserving the existing lint result API.
- Feature: support `zemdomu-disable-next`, `zemdomu-disable`, and `zemdomu-enable` directives in HTML, JSX, TSX, and Vue ProjectLinter analysis.
- Feature: export advisory and house-style rule classification metadata and default `singleH1`, `requireTableCaption`, `requireSectionHeading`, and `requireNavLinks` to warning severity.

### Docs

- Docs: align the Core README and npm description with the approved semantic
  accessibility static-analysis positioning, public product names, supported
  cross-component scope, and layered-testing limits.
- Docs: publish the completed diagnostic-accuracy study with a pinned 10-repository HTML, React, and Vue corpus, 407 adjudicated findings, seeded-recall evidence, and rendered axe-core comparisons.
- Docs: approve canonical ZemDomu positioning, public product names, fair comparison principles, and separate Core capability and VS Code Extension 1.0 milestones.
- Docs: define the supported `zemdomu` package-root API for file and project analysis, including subpath deprecation and integration ownership boundaries.

### Security

- Security: update dependency overrides and the lockfile to patched js-yaml, brace-expansion, and related transitive versions.

## 1.3.19

### Bugfix

- Bugfix: allow explicit empty `alt=""` values for decorative images while still warning when `<img>` has no alt attribute.
- Bugfix: treat framework host `index.html` files as app shells so document-only rules do not report ZMD013, ZMD019, or ZMD020 there, while parsing `.html` files as HTML to avoid false parse errors.

### Security

- Security: update Core build dependency and dependency overrides to clear npm audit vulnerabilities.

## 1.3.18

### Bugfix

- Bugfix: requireLinkText now accepts accessible names from aria-label, aria-labelledby, and img alt text.
- Bugfix: validate <html lang> values against a BCP47-ish format and flag invalid tags.
- Bugfix: requireAltText now checks inline SVG icons used as images or icon-only controls.

### Feature

- Feature: add `requireDocumentTitle` (ZMD019) to require a non-empty `<title>` in HTML documents.
- Feature: add `requireSingleMain` (ZMD020) to enforce exactly one `<main>` landmark in HTML documents.
- Feature: add `ariaValidAttrValue` (ZMD021) to validate supported static ARIA attribute values.
- Feature: add npm funding metadata linking to Buy Me a Coffee for `npm fund`.

### Security

- Security: override @isaacs/brace-expansion to 5.0.1 to address the dependabot alert.
- Security: add dependency overrides for diff, minimatch, and serialize-javascript to resolve dependabot vulnerability alerts without changing core lint behavior.

### Chore

- Chore: remove tracked out/ build output and clean it after tests.

### Docs

- Docs: add a "Why ZemDomu vs alternatives" section to the core README.

## 1.3.17

- Feature: add ZMD018 to flag unresolved TODO-ZMD placeholders in markup
- Feature: allow aria-label/aria-labelledby to satisfy section heading requirements (ZMD001)
- Bugfix: warn when <caption> exists but is empty (matches ZMD008 quick fix output)
- Bugfix: requireButtonText now checks accessible names from aria-label, aria-labelledby, content text, and img alt while ignoring hidden text
- Bugfix: requireLabelForFormControls now respects htmlFor in JSX and aria-labelledby text resolution
- Bugfix: ProjectLinter now attaches filePath to per-file lint results for easier attribution

## 1.3.16

- Feature: allow cross-component list items to satisfy list nesting when rendered inside <ul>/<ol>
- Feature: allow section headings provided by child components to satisfy <section> requirements
- Bugfix: avoid singleH1 warnings when <h1> render paths are mutually exclusive (returns, ternaries, v-if/v-else)
- Bugfix: allow router/link components with href/to to satisfy <nav> link requirements
- Docs: clarify CLI custom rule usage and custom-rules directory requirement
- Docs: add sample custom rule file for CLI usage
-performance: add CLI perf report and slowest logging, plus tests
-chore: add regression test for parse errors across multiple files
-feature: export additional JSX helper utilities for custom rules

## 1.3.15

- Bugfix: handle dynamic anchor href/text bindings without false positives, and flag explicitly empty values (tests + fixtures updated)
- Bugfix: allow dynamic img alt bindings while still flagging empty/undefined alt values
- Bugfix: clarify link/alt warnings when values are possibly empty or undefined
- Bugfix: avoid list nesting warnings for JSX map output inside lists

## 1.3.0

- Cross-component: follow local imports automatically
- Support TS path aliases (`baseUrl` + `paths`)
- Tests: entry-only + alias traversal
