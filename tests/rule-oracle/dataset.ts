import {
  applicable,
  defineRuleOracleMatrix,
  notApplicable,
  RuleOracleCase,
  RuleOracleSyntax,
} from "./schema";

function allSyntaxes() {
  return {
    html: applicable(),
    jsx: applicable(),
    tsx: applicable(),
    vue: applicable(),
  };
}

function htmlDocumentRule() {
  return {
    html: applicable(),
    jsx: applicable(),
    tsx: applicable(),
    vue: notApplicable(
      "A Vue SFC template does not own the rendered page-level document root."
    ),
  };
}

function composedPageRule() {
  const rationale =
    "This rule consumes a resolved SemanticPageDocument through ProjectLinter.lintPageDiagnostics, not an isolated source file.";
  return {
    html: notApplicable(rationale),
    jsx: notApplicable(rationale),
    tsx: notApplicable(rationale),
    vue: notApplicable(rationale),
  };
}

function componentFixtureSource(
  syntax: "jsx" | "tsx",
  markup: string,
  setup = ""
): string {
  const returnType = syntax === "tsx" ? ": JSX.Element" : "";
  return `${setup}${setup ? "\n" : ""}export default function Fixture()${returnType} {
  return (${markup});
}`;
}

function jsxRequireAltTextCases(
  syntax: "jsx" | "tsx"
): readonly RuleOracleCase[] {
  const label = syntax.toUpperCase();
  const typedString = syntax === "tsx" ? ": string" : "";
  const fixture = (markup: string, setup = "") =>
    componentFixtureSource(syntax, markup, setup);

  return [
    {
      id: `require-alt-text-${syntax}-missing-img`,
      title: `reports a ${label} image without alt text`,
      kind: "known-bad",
      rationale: `${label} images need an alt attribute, including when their source is dynamic.`,
      source: fixture(`<img src="/avatar.png" />`),
      expected: {
        count: 1,
        offsets: [{ needle: "<img" }],
        messageIncludes: "missing alt",
      },
    },
    {
      id: `require-alt-text-${syntax}-role-img-svg-missing-name`,
      title: `reports a ${label} SVG image without an accessible name`,
      kind: "known-bad",
      rationale: "An SVG exposed with role=img needs a programmatically determinable name.",
      source: fixture(`<svg role="img"><path d="M0 0h10v10z" /></svg>`),
      expected: {
        count: 1,
        offsets: [{ needle: "<svg" }],
        messageIncludes: "missing accessible name",
      },
    },
    {
      id: `require-alt-text-${syntax}-icon-button-missing-name`,
      title: `reports an unlabeled ${label} icon-only button`,
      kind: "known-bad",
      rationale: "The icon-only button lacks an accessible name, so the rule reports its unnamed SVG content.",
      source: fixture(
        `<button><svg><path d="M0 0h10v10z" /></svg></button>`
      ),
      expected: {
        count: 1,
        offsets: [{ needle: "<svg" }],
        messageIncludes: "missing accessible name",
      },
    },
    {
      id: `require-alt-text-${syntax}-icon-button-unresolved-parent-labelledby`,
      title: `reports a ${label} icon-only button with an unresolved parent label`,
      kind: "known-bad",
      rationale: "The button remains unnamed when its aria-labelledby reference does not resolve to accessible text.",
      source: fixture(
        `<button aria-labelledby="missing-label"><svg><path /></svg></button>`
      ),
      expected: {
        count: 1,
        offsets: [{ needle: "<svg" }],
        messageIncludes: "missing accessible name",
      },
    },
    {
      id: `require-alt-text-${syntax}-svg-unresolved-labelledby`,
      title: `reports a ${label} SVG with an unresolved label reference`,
      kind: "known-bad",
      rationale: "aria-labelledby does not name an SVG when it references no element with text.",
      source: fixture(
        `<><span id="chart-label"></span><svg role="img" aria-labelledby="missing-label"><path /></svg></>`
      ),
      expected: {
        count: 1,
        offsets: [{ needle: "<svg" }],
        messageIncludes: "missing accessible name",
      },
    },
    {
      id: `require-alt-text-${syntax}-svg-empty-title`,
      title: `reports a ${label} SVG whose title is empty`,
      kind: "known-bad",
      rationale: "An empty title element does not provide an accessible name for an SVG image.",
      source: fixture(
        `<svg role="img"><title>   </title><path d="M0 0h10v10z" /></svg>`
      ),
      expected: {
        count: 1,
        offsets: [{ needle: "<svg" }],
        messageIncludes: "missing accessible name",
      },
    },
    {
      id: `require-alt-text-${syntax}-static-alt`,
      title: `accepts a ${label} image with static alt text`,
      kind: "known-good",
      rationale: "A non-empty alt attribute supplies the image text alternative.",
      source: fixture(`<img src="/avatar.png" alt="Profile" />`),
      expected: { count: 0, offsets: [] },
    },
    {
      id: `require-alt-text-${syntax}-decorative-empty-alt`,
      title: `accepts a decorative ${label} image with empty alt text`,
      kind: "known-good",
      rationale: "An explicit empty alt attribute removes a decorative image from the accessibility tree.",
      source: fixture(`<img src="/divider.png" alt="" />`),
      expected: { count: 0, offsets: [] },
    },
    {
      id: `require-alt-text-${syntax}-dynamic-alt`,
      title: `accepts an intentional dynamic ${label} alt value`,
      kind: "ambiguous",
      rationale: "A source linter can verify the dynamic alt source but cannot prove its runtime value.",
      source: fixture(
        `<img src="/avatar.png" alt={description} />`,
        `const description${typedString} = "Profile";`
      ),
      expected: { count: 0, offsets: [] },
    },
    {
      id: `require-alt-text-${syntax}-svg-aria-label`,
      title: `accepts a ${label} SVG named by aria-label`,
      kind: "known-good",
      rationale: "A non-empty aria-label provides an accessible name for an SVG image.",
      source: fixture(
        `<svg role="img" aria-label="Sales chart"><path /></svg>`
      ),
      expected: { count: 0, offsets: [] },
    },
    {
      id: `require-alt-text-${syntax}-svg-title`,
      title: `accepts a ${label} SVG named by title`,
      kind: "known-good",
      rationale: "A non-empty title element provides the SVG image's accessible name.",
      source: fixture(
        `<svg role="img"><title>Sales chart</title><path /></svg>`
      ),
      expected: { count: 0, offsets: [] },
    },
    {
      id: `require-alt-text-${syntax}-svg-labelledby`,
      title: `accepts a ${label} SVG named by aria-labelledby`,
      kind: "known-good",
      rationale: "aria-labelledby supplies a name when it references an element with accessible text.",
      source: fixture(
        `<><span id="chart-label">Sales chart</span><svg role="img" aria-labelledby="chart-label"><path /></svg></>`
      ),
      expected: { count: 0, offsets: [] },
    },
    {
      id: `require-alt-text-${syntax}-hidden-svg`,
      title: `does not report an assistive-technology-hidden ${label} SVG`,
      kind: "ambiguous",
      rationale: "aria-hidden removes the SVG from the accessibility tree, but source analysis cannot prove that hiding it is appropriate.",
      source: fixture(
        `<svg role="img" aria-hidden="true"><path /></svg>`
      ),
      expected: { count: 0, offsets: [] },
    },
    {
      id: `require-alt-text-${syntax}-standalone-svg`,
      title: `does not report a standalone unlabeled ${label} SVG`,
      kind: "ambiguous",
      rationale: "This rule deliberately limits SVG checks to role=img and icon-only controls; no warning is not an accessibility guarantee.",
      source: fixture(`<svg><path d="M0 0h10v10z" /></svg>`),
      expected: { count: 0, offsets: [] },
    },
    {
      id: `require-alt-text-${syntax}-icon-button-parent-label`,
      title: `accepts a ${label} icon-only button named on the parent`,
      kind: "known-good",
      rationale: "An explicit aria-label names the button, so its child SVG does not need a redundant name.",
      source: fixture(
        `<button aria-label="Save"><svg><path /></svg></button>`
      ),
      expected: { count: 0, offsets: [] },
    },
    {
      id: `require-alt-text-${syntax}-icon-button-parent-labelledby`,
      title: `accepts a ${label} icon-only button named by parent aria-labelledby`,
      kind: "known-good",
      rationale: "A resolved aria-labelledby reference names the button, so its child SVG does not need a redundant name.",
      source: fixture(
        `<><span id="save-label">Save</span><button aria-labelledby="save-label"><svg><path /></svg></button></>`
      ),
      expected: { count: 0, offsets: [] },
    },
    {
      id: `require-alt-text-${syntax}-icon-button-visible-text`,
      title: `accepts a ${label} SVG button with visible text`,
      kind: "known-good",
      rationale: "The SVG is not the button's sole content when visible text names the control.",
      source: fixture(
        `<button><svg><path /></svg><span>Save</span></button>`
      ),
      expected: { count: 0, offsets: [] },
    },
    {
      id: `require-alt-text-${syntax}-svg-dynamic-aria-label`,
      title: `accepts an intentional dynamic ${label} SVG label`,
      kind: "ambiguous",
      rationale: "A dynamic aria-label is an intentional name source whose runtime value needs separate validation.",
      source: fixture(
        `<svg role="img" aria-label={label}><path /></svg>`,
        `const label${typedString} = "Sales chart";`
      ),
      expected: { count: 0, offsets: [] },
    },
  ];
}

function vueFixtureSource(template: string, setup = ""): string {
  return `${setup ? `<script setup lang="ts">\n${setup}\n</script>\n` : ""}<template>\n  ${template}\n</template>`;
}

const requireAltTextCases: Record<RuleOracleSyntax, readonly RuleOracleCase[]> = {
  html: [
    {
      id: "require-alt-text-html-missing",
      title: "reports each HTML image without alt text",
      kind: "known-bad",
      rationale: "Every informative HTML image needs a text alternative.",
      source: `<main>
  <img src="hero.png">
  <img src="portrait.png">
</main>`,
      expected: {
        count: 2,
        offsets: [
          { needle: "<img", occurrence: 0 },
          { needle: "<img", occurrence: 1 },
        ],
        messageIncludes: "missing alt",
      },
    },
    {
      id: "require-alt-text-html-role-img-svg-missing-name",
      title: "reports an HTML SVG image without an accessible name",
      kind: "known-bad",
      rationale: "An SVG exposed with role=img needs a programmatically determinable name.",
      source: `<svg role="img"><path d="M0 0h10v10z"></path></svg>`,
      expected: {
        count: 1,
        offsets: [{ needle: "<svg" }],
        messageIncludes: "missing accessible name",
      },
    },
    {
      id: "require-alt-text-html-icon-link-missing-name",
      title: "reports an unlabeled HTML icon-only link",
      kind: "known-bad",
      rationale: "The icon-only link lacks an accessible name, so the rule reports its unnamed SVG content.",
      source: `<a href="/reports"><svg><path></path></svg></a>`,
      expected: {
        count: 1,
        offsets: [{ needle: "<svg" }],
        messageIncludes: "missing accessible name",
      },
    },
    {
      id: "require-alt-text-html-icon-link-unresolved-parent-labelledby",
      title: "reports an HTML icon-only link with an unresolved parent label",
      kind: "known-bad",
      rationale: "The link remains unnamed when its aria-labelledby reference does not resolve to accessible text.",
      source: `<a href="/reports" aria-labelledby="missing-label"><svg><path></path></svg></a>`,
      expected: {
        count: 1,
        offsets: [{ needle: "<svg" }],
        messageIncludes: "missing accessible name",
      },
    },
    {
      id: "require-alt-text-html-svg-unresolved-labelledby",
      title: "reports an HTML SVG with an unresolved label reference",
      kind: "known-bad",
      rationale: "aria-labelledby does not name an SVG when it references no element with text.",
      source: `<span id="chart-label"></span><svg role="img" aria-labelledby="missing-label"><path></path></svg>`,
      expected: {
        count: 1,
        offsets: [{ needle: "<svg" }],
        messageIncludes: "missing accessible name",
      },
    },
    {
      id: "require-alt-text-html-svg-empty-title",
      title: "reports an HTML SVG whose title is empty",
      kind: "known-bad",
      rationale: "An empty title element does not provide an accessible name for an SVG image.",
      source: `<svg role="img"><title>   </title><path></path></svg>`,
      expected: {
        count: 1,
        offsets: [{ needle: "<svg" }],
        messageIncludes: "missing accessible name",
      },
    },
    {
      id: "require-alt-text-html-static-alt",
      title: "accepts an HTML image with alt text",
      kind: "known-good",
      rationale: "A non-empty alt attribute supplies the image text alternative.",
      source: `<img src="hero.png" alt="Mountain at sunrise">`,
      expected: { count: 0, offsets: [] },
    },
    {
      id: "require-alt-text-html-decorative-empty-alt",
      title: "accepts a decorative HTML image with empty alt text",
      kind: "known-good",
      rationale: "An explicit empty alt attribute removes a decorative image from the accessibility tree.",
      source: `<img src="divider.png" alt="">`,
      expected: { count: 0, offsets: [] },
    },
    {
      id: "require-alt-text-html-picture-fallback-alt",
      title: "accepts an HTML picture whose fallback image has alt text",
      kind: "known-good",
      rationale: "The img fallback remains the text-alternative owner inside a picture element.",
      source: `<picture><source srcset="hero.avif" type="image/avif"><img src="hero.png" alt="Mountain at sunrise"></picture>`,
      expected: { count: 0, offsets: [] },
    },
    {
      id: "require-alt-text-html-svg-aria-label",
      title: "accepts an HTML SVG named by aria-label",
      kind: "known-good",
      rationale: "A non-empty aria-label provides an accessible name for an SVG image.",
      source: `<svg role="img" aria-label="Sales chart"><path></path></svg>`,
      expected: { count: 0, offsets: [] },
    },
    {
      id: "require-alt-text-html-svg-title",
      title: "accepts an HTML SVG named by title",
      kind: "known-good",
      rationale: "A non-empty title element provides the SVG image's accessible name.",
      source: `<svg role="img"><title>Sales chart</title><path></path></svg>`,
      expected: { count: 0, offsets: [] },
    },
    {
      id: "require-alt-text-html-svg-labelledby",
      title: "accepts an HTML SVG named by aria-labelledby",
      kind: "known-good",
      rationale: "aria-labelledby supplies a name when it references an element with accessible text.",
      source: `<span id="chart-label">Sales chart</span><svg role="img" aria-labelledby="chart-label"><path></path></svg>`,
      expected: { count: 0, offsets: [] },
    },
    {
      id: "require-alt-text-html-hidden-svg",
      title: "does not report an assistive-technology-hidden HTML SVG",
      kind: "ambiguous",
      rationale: "aria-hidden removes the SVG from the accessibility tree, but source analysis cannot prove that hiding it is appropriate.",
      source: `<svg role="img" aria-hidden="true"><path></path></svg>`,
      expected: { count: 0, offsets: [] },
    },
    {
      id: "require-alt-text-html-standalone-svg",
      title: "does not report a standalone unlabeled HTML SVG",
      kind: "ambiguous",
      rationale: "This rule deliberately limits SVG checks to role=img and icon-only controls; no warning is not an accessibility guarantee.",
      source: `<svg><path></path></svg>`,
      expected: { count: 0, offsets: [] },
    },
    {
      id: "require-alt-text-html-icon-link-visible-text",
      title: "accepts an HTML SVG link with visible text",
      kind: "known-good",
      rationale: "The SVG is not the link's sole content when visible text names the link.",
      source: `<a href="/reports"><svg><path></path></svg><span>Reports</span></a>`,
      expected: { count: 0, offsets: [] },
    },
    {
      id: "require-alt-text-html-icon-link-parent-label",
      title: "accepts an HTML icon-only link named on the parent",
      kind: "known-good",
      rationale: "An explicit aria-label names the link, so its child SVG does not need a redundant name.",
      source: `<a href="/reports" aria-label="Reports"><svg><path></path></svg></a>`,
      expected: { count: 0, offsets: [] },
    },
    {
      id: "require-alt-text-html-icon-link-parent-labelledby",
      title: "accepts an HTML icon-only link named by parent aria-labelledby",
      kind: "known-good",
      rationale: "A resolved aria-labelledby reference names the link, so its child SVG does not need a redundant name.",
      source: `<span id="reports-label">Reports</span><a href="/reports" aria-labelledby="reports-label"><svg><path></path></svg></a>`,
      expected: { count: 0, offsets: [] },
    },
    {
      id: "require-alt-text-html-svg-multiple-labelledby",
      title: "accepts an HTML SVG named by multiple references",
      kind: "known-good",
      rationale: "aria-labelledby can combine text from multiple existing label elements.",
      source: `<span id="chart-title">Sales</span><span id="chart-detail">by quarter</span><svg role="img" aria-labelledby="chart-title chart-detail"><path></path></svg>`,
      expected: { count: 0, offsets: [] },
    },
  ],
  jsx: jsxRequireAltTextCases("jsx"),
  tsx: jsxRequireAltTextCases("tsx"),
  vue: [
    {
      id: "require-alt-text-vue-missing",
      title: "reports a Vue template image without alt text",
      kind: "known-bad",
      rationale: "A bound image source does not provide a Vue image text alternative.",
      source: `<script setup lang="ts">
const source: string = "/avatar.png";
</script>
<template>
  <img :src="source">
</template>`,
      expected: {
        count: 1,
        offsets: [{ needle: "<img" }],
        messageIncludes: "missing alt",
      },
    },
    {
      id: "require-alt-text-vue-role-img-svg-missing-name",
      title: "reports a Vue SVG image without an accessible name",
      kind: "known-bad",
      rationale: "An SVG exposed with role=img needs a programmatically determinable name.",
      source: vueFixtureSource(`<svg role="img"><path /></svg>`),
      expected: {
        count: 1,
        offsets: [{ needle: "<svg" }],
        messageIncludes: "missing accessible name",
      },
    },
    {
      id: "require-alt-text-vue-icon-button-missing-name",
      title: "reports an unlabeled Vue icon-only button",
      kind: "known-bad",
      rationale: "The icon-only button lacks an accessible name, so the rule reports its unnamed SVG content.",
      source: vueFixtureSource(`<button><svg><path /></svg></button>`),
      expected: {
        count: 1,
        offsets: [{ needle: "<svg" }],
        messageIncludes: "missing accessible name",
      },
    },
    {
      id: "require-alt-text-vue-icon-button-unresolved-parent-labelledby",
      title: "reports a Vue icon-only button with an unresolved parent label",
      kind: "known-bad",
      rationale: "The button remains unnamed when its aria-labelledby reference does not resolve to accessible text.",
      source: vueFixtureSource(
        `<button aria-labelledby="missing-label"><svg><path /></svg></button>`
      ),
      expected: {
        count: 1,
        offsets: [{ needle: "<svg" }],
        messageIncludes: "missing accessible name",
      },
    },
    {
      id: "require-alt-text-vue-svg-unresolved-labelledby",
      title: "reports a Vue SVG with an unresolved label reference",
      kind: "known-bad",
      rationale: "aria-labelledby does not name an SVG when it references no element with text.",
      source: vueFixtureSource(
        `<span id="chart-label"></span><svg role="img" aria-labelledby="missing-label"><path /></svg>`
      ),
      expected: {
        count: 1,
        offsets: [{ needle: "<svg" }],
        messageIncludes: "missing accessible name",
      },
    },
    {
      id: "require-alt-text-vue-svg-empty-title",
      title: "reports a Vue SVG whose title is empty",
      kind: "known-bad",
      rationale: "An empty title element does not provide an accessible name for an SVG image.",
      source: vueFixtureSource(
        `<svg role="img"><title>   </title><path /></svg>`
      ),
      expected: {
        count: 1,
        offsets: [{ needle: "<svg" }],
        messageIncludes: "missing accessible name",
      },
    },
    {
      id: "require-alt-text-vue-static-alt",
      title: "accepts a Vue template image with alt text",
      kind: "known-good",
      rationale: "A Vue template alt attribute supplies the image text alternative.",
      source: `<script setup lang="ts">
const source: string = "/avatar.png";
</script>
<template>
  <img :src="source" alt="Profile">
</template>`,
      expected: { count: 0, offsets: [] },
    },
    {
      id: "require-alt-text-vue-decorative-empty-alt",
      title: "accepts a decorative Vue image with empty alt text",
      kind: "known-good",
      rationale: "An explicit empty alt attribute removes a decorative image from the accessibility tree.",
      source: vueFixtureSource(`<img src="/divider.png" alt="">`),
      expected: { count: 0, offsets: [] },
    },
    {
      id: "require-alt-text-vue-bound-alt",
      title: "accepts an intentional bound Vue alt value",
      kind: "ambiguous",
      rationale: "A source linter can verify the bound alt source but cannot prove its runtime value.",
      source: vueFixtureSource(
        `<img :src="source" :alt="description">`,
        `const source: string = "/avatar.png";\nconst description: string = "Profile";`
      ),
      expected: { count: 0, offsets: [] },
    },
    {
      id: "require-alt-text-vue-svg-aria-label",
      title: "accepts a Vue SVG named by aria-label",
      kind: "known-good",
      rationale: "A non-empty aria-label provides an accessible name for an SVG image.",
      source: vueFixtureSource(
        `<svg role="img" aria-label="Sales chart"><path /></svg>`
      ),
      expected: { count: 0, offsets: [] },
    },
    {
      id: "require-alt-text-vue-svg-title",
      title: "accepts a Vue SVG named by title",
      kind: "known-good",
      rationale: "A non-empty title element provides the SVG image's accessible name.",
      source: vueFixtureSource(
        `<svg role="img"><title>Sales chart</title><path /></svg>`
      ),
      expected: { count: 0, offsets: [] },
    },
    {
      id: "require-alt-text-vue-svg-labelledby",
      title: "accepts a Vue SVG named by aria-labelledby",
      kind: "known-good",
      rationale: "aria-labelledby supplies a name when it references an element with accessible text.",
      source: vueFixtureSource(
        `<span id="chart-label">Sales chart</span><svg role="img" aria-labelledby="chart-label"><path /></svg>`
      ),
      expected: { count: 0, offsets: [] },
    },
    {
      id: "require-alt-text-vue-hidden-svg",
      title: "does not report an assistive-technology-hidden Vue SVG",
      kind: "ambiguous",
      rationale: "aria-hidden removes the SVG from the accessibility tree, but source analysis cannot prove that hiding it is appropriate.",
      source: vueFixtureSource(
        `<svg role="img" aria-hidden="true"><path /></svg>`
      ),
      expected: { count: 0, offsets: [] },
    },
    {
      id: "require-alt-text-vue-standalone-svg",
      title: "does not report a standalone unlabeled Vue SVG",
      kind: "ambiguous",
      rationale: "This rule deliberately limits SVG checks to role=img and icon-only controls; no warning is not an accessibility guarantee.",
      source: vueFixtureSource(`<svg><path /></svg>`),
      expected: { count: 0, offsets: [] },
    },
    {
      id: "require-alt-text-vue-icon-button-parent-label",
      title: "accepts a Vue icon-only button named on the parent",
      kind: "known-good",
      rationale: "An explicit aria-label names the button, so its child SVG does not need a redundant name.",
      source: vueFixtureSource(
        `<button aria-label="Save"><svg><path /></svg></button>`
      ),
      expected: { count: 0, offsets: [] },
    },
    {
      id: "require-alt-text-vue-icon-button-parent-labelledby",
      title: "accepts a Vue icon-only button named by parent aria-labelledby",
      kind: "known-good",
      rationale: "A resolved aria-labelledby reference names the button, so its child SVG does not need a redundant name.",
      source: vueFixtureSource(
        `<span id="save-label">Save</span><button aria-labelledby="save-label"><svg><path /></svg></button>`
      ),
      expected: { count: 0, offsets: [] },
    },
    {
      id: "require-alt-text-vue-icon-button-visible-text",
      title: "accepts a Vue SVG button with visible text",
      kind: "known-good",
      rationale: "The SVG is not the button's sole content when visible text names the control.",
      source: vueFixtureSource(
        `<button><svg><path /></svg><span>Save</span></button>`
      ),
      expected: { count: 0, offsets: [] },
    },
    {
      id: "require-alt-text-vue-svg-bound-aria-label",
      title: "accepts an intentional bound Vue SVG label",
      kind: "ambiguous",
      rationale: "A bound aria-label is an intentional name source whose runtime value needs separate validation.",
      source: vueFixtureSource(
        `<svg role="img" :aria-label="label"><path /></svg>`,
        `const label: string = "Sales chart";`
      ),
      expected: { count: 0, offsets: [] },
    },
  ],
};

function keyboardCases(syntax: RuleOracleSyntax): RuleOracleCase[] {
  const jsx = syntax === 'jsx' || syntax === 'tsx';
  const transform = (markup: string) => markup
    .replace(/CLICK/g, jsx ? 'onClick={() => {}}' : syntax === 'vue' ? '@click="save"' : 'onclick="save()"')
    .replace(/KEY/g, jsx ? 'onKeyDown={() => {}}' : syntax === 'vue' ? '@keydown.enter="save"' : 'onkeydown="key(event)"')
    .replace(/FOCUS/g, jsx ? 'tabIndex={0}' : 'tabindex="0"');
  const wrap = (markup: string) => jsx ? componentFixtureSource(syntax, markup)
    : syntax === 'vue' ? `<template>\n${markup}\n</template>` : markup;
  const bad = [
    ['pointer-only', '<div CLICK>Save</div>'],
    ['no-key-handler', '<div role="button" FOCUS CLICK>Save</div>'],
    ['no-focus', '<div role="button" KEY CLICK>Save</div>'],
    ['no-role', '<div FOCUS KEY CLICK>Save</div>'],
    ['empty-href', '<a href="" CLICK>Save</a>'],
  ];
  const good = [
    ['native-button', '<button type="button" CLICK>Save</button>'],
    ['native-link', '<a href="/save" CLICK>Save</a>'],
    ['native-input', '<input type="checkbox" CLICK />'],
    ['native-select', '<select CLICK><option>Save</option></select>'],
    ['native-textarea', '<textarea CLICK>Save</textarea>'],
    ['custom-button', '<div role="button" FOCUS KEY CLICK>Save</div>'],
    ['custom-link', '<span role="link" FOCUS KEY CLICK>Save</span>'],
    ['hidden-parent', '<div hidden><span CLICK>Save</span></div>'],
    ['aria-hidden', '<div aria-hidden="true" CLICK>Save</div>'],
    ['no-pointer-handler', '<div>Save</div>'],
  ];
  const result: RuleOracleCase[] = [...bad, ...good].map(([name, markup], index) => ({
    id: `keyboard-${syntax}-${name}`, title: name,
    kind: index < bad.length ? 'known-bad' : 'known-good',
    rationale: index < bad.length ? 'This source control lacks one of the checked interaction prerequisites; runtime keyboard equivalence still needs review.'
      : 'Native behavior, explicit source prerequisites, hidden content, or absence of click behavior does not match this warning.',
    source: wrap(transform(markup)),
    expected: { count: index < bad.length ? 1 : 0, offsets: index < bad.length ? [{ needle: markup.startsWith('<a ') ? '<a ' : '<div ' }] : [] },
  }));
  result.push({
    id: `keyboard-${syntax}-unknown-component`, title: 'Unresolved component', kind: 'ambiguous',
    rationale: 'Custom component behavior is not established from the event prop alone.',
    source: wrap(transform(jsx || syntax === 'vue' ? '<Section CLICK>Save</Section>' : '<custom-control CLICK>Save</custom-control>')),
    expected: { count: 0, offsets: [] },
  });
  return result;
}

function nestedCases(syntax: RuleOracleSyntax): RuleOracleCase[] {
  const jsx = syntax === 'jsx' || syntax === 'tsx';
  const bad = [
    ['button-link', '<button><a href="/more">More</a></button>', '<a '],
    ['button-input', '<button><input type="text" /></button>', '<input '],
    ['link-button', '<a href="/item"><button>Buy</button></a>', '<button>'],
    ['role-button-select', '<div role="button"><select><option>Buy</option></select></div>', '<select>'],
    ['deep-link', '<button><span><a href="/more">More</a></span></button>', '<a '],
  ];
  const good = [
    ['button-text', '<button>Save</button>'], ['link-text', '<a href="/more"><span>More</span></a>'],
    ['siblings', '<div><button>Save</button><a href="/more">More</a></div>'], ['plain-text', '<button><span>Save</span></button>'],
    ['container', '<div><input type="text" /></div>'], ['listbox', '<div role="listbox"><div role="option" tabindex="0">Item</div></div>'],
    ['disabled', '<button><input disabled /></button>'], ['hidden-input', '<button><input type="hidden" /></button>'],
    ['hidden-parent', '<div hidden><button><a href="/more">More</a></button></div>'], ['no-href', '<button><a>Text</a></button>'],
  ];
  return [...bad, ...good].map(([id, markup, target], index) => ({
    id: `nested-${syntax}-${id}`, title: id, kind: index < bad.length ? 'known-bad' : 'known-good',
    rationale: index < bad.length ? 'A separate focusable control is inside a button or link container.' : 'This does not establish prohibited interactive nesting.',
    source: jsx ? componentFixtureSource(syntax, markup.replace(/tabindex/g, 'tabIndex')) : syntax === 'vue' ? `<template>${markup}</template>` : markup,
    expected: { count: index < bad.length ? 1 : 0, offsets: target ? [{ needle: target }] : [] },
  }));
}

function ariaCheckedCases(syntax: RuleOracleSyntax): RuleOracleCase[] {
  const vue = syntax === "vue";
  const jsx = syntax === "jsx" || syntax === "tsx";
  const wrap = (markup: string) => jsx
    ? componentFixtureSource(syntax, `<>${markup}</>`)
    : vue ? `<template>\n${markup}\n</template>` : markup;
  const cases: RuleOracleCase[] = [
    {
      id: `aria-checked-${syntax}-missing`,
      title: "reports custom checkboxes and switches with no checked state",
      kind: "known-bad",
      rationale: "ARIA checkbox and switch roles require aria-checked when the element has no native checked state.",
      source: wrap(`<button role="checkbox">Select</button>
<span role="switch">Notifications</span>
<input type="text" role="checkbox" />`),
      expected: {
        count: 3,
        offsets: [{ needle: "<button" }, { needle: "<span" }, { needle: "<input" }],
        messageIncludes: "missing aria-checked",
      },
    },
    {
      id: `aria-checked-${syntax}-present-or-native`,
      title: "accepts checked states and native checked inputs",
      kind: "known-good",
      rationale: "An explicit checked state or a native checkable input supplies the required semantics.",
      source: wrap(`<button role="checkbox" aria-checked="mixed">Select</button>
<button role="switch" aria-checked="false">Notifications</button>
<input type="checkbox" />
<input type="checkbox" role="checkbox" />
<input type="CHECKBOX" role="switch" />
<input type="radio" role="checkbox" />
<input type="radio" role="menuitemradio" />
<input type="checkbox" role="menuitemcheckbox" />
<div role="menuitemcheckbox" aria-checked="false">Email</div>
<button role="button switch">Save</button>`),
      expected: { count: 0, offsets: [] },
    },
    {
      id: `aria-checked-${syntax}-menu-items`,
      title: "reports absent checked state on menu items",
      kind: "known-bad",
      rationale: "Zulip's label does not inherit checkedness from its radio. Mattermost's checkbox icon is visual state.",
      source: wrap(`<div role="menu"><input type="radio" id="muted" checked />
<label role="menuitemradio" for="muted" aria-label="Mute">Mute</label>
<div role="menuitemcheckbox"><i class="icon-checkbox-marked" />Email</div></div>`),
      expected: { count: 2, offsets: [{ needle: "<label" }, { needle: '<div role="menuitemcheckbox"' }] },
    },
  ];
  if (jsx) {
    cases.push({
      id: `aria-checked-${syntax}-unknown-props`,
      title: "allows bound state and unresolved props or components",
      kind: "ambiguous",
      rationale: "Props or component internals can supply the native element, its role, or its checked state.",
      source: wrap(`<button role="checkbox" aria-checked={checked}>Select</button>
<button role="switch" {...props}>Notifications</button>
<input type={type} role="checkbox" />
<Widget role="checkbox" />`),
      expected: { count: 0, offsets: [] },
    }, {
      id: `aria-checked-${syntax}-null-state`,
      title: "reports a null state on a JSX switch",
      kind: "known-bad",
      rationale: "A null attribute value leaves aria-checked absent in the rendered element.",
      source: wrap(`<button role={'switch'} aria-checked={null}>Notifications</button>`),
      expected: { count: 1, offsets: [{ needle: "<button" }] },
    });
  }
  if (vue) {
    // Reduced from Directus v-checkbox.vue at 2395bac505d13257280d40bc449787e83d3f29cc.
    const directusCheckbox = `<component
  :is="customValue ? 'div' : 'button'"
  role="checkbox"
  :aria-pressed="isChecked ? 'true' : 'false'"
>Select</component>`;
    cases.push({
      id: "aria-checked-vue-directus-checkbox",
      title: "reports the Directus checkbox that supplies aria-pressed alone",
      kind: "known-bad",
      rationale: "Both possible native tags require aria-checked, which aria-pressed does not supply.",
      source: wrap(directusCheckbox),
      expected: { count: 1, offsets: [{ needle: "<component" }], messageIncludes: "missing aria-checked" },
    }, {
      id: "aria-checked-vue-directus-checkbox-corrected",
      title: "accepts the Directus checkbox with a bound checked state",
      kind: "known-good",
      rationale: "The bound checked state exposes the checkbox's current state for either native tag.",
      source: wrap(directusCheckbox.replace(":aria-pressed", ":aria-checked")),
      expected: { count: 0, offsets: [] },
    }, {
      id: "aria-checked-vue-unknown-bindings",
      title: "allows unresolved bindings, components, and native target branches",
      kind: "ambiguous",
      rationale: "Bindings can supply the checked state or choose a native input that supplies it.",
      source: wrap(`<button role="checkbox" v-bind="$attrs">Select</button>
<button role="switch" :[attribute]="value">Notifications</button>
<component :is="tag" role="checkbox" />
<component :is="useNative ? 'input' : 'button'" type="checkbox" role="checkbox" />
<Widget role="switch" />`),
      expected: { count: 0, offsets: [] },
    }, {
      id: "aria-checked-vue-bound-role",
      title: "reports a switch with a literal bound role and null checked state",
      kind: "known-bad",
      rationale: "The bound role resolves to switch, but Vue omits the explicitly null attribute.",
      source: wrap(`<button :role="'switch'" :aria-checked="null">Notifications</button>`),
      expected: { count: 1, offsets: [{ needle: "<button" }] },
    });
  }
  return cases;
}

function comboboxControlsCases(syntax: RuleOracleSyntax): RuleOracleCase[] {
  const jsx = syntax === "jsx" || syntax === "tsx";
  const wrap = (markup: string) => jsx
    ? componentFixtureSource(syntax, `<>${markup}</>`)
    : syntax === "vue" ? `<template>\n${markup}\n</template>` : markup;
  const cases: RuleOracleCase[] = [{
    id: `combobox-controls-${syntax}-open`,
    title: "reports a statically open combobox with no aria-controls",
    kind: "known-bad",
    rationale: "The combobox explicitly declares its popup open and aria-owns alone does not identify it as a controlled popup.",
    source: wrap(`<input role="combobox" aria-expanded="true" aria-owns="results" />
<div role="listbox" id="results"></div>`),
    expected: { count: 1, offsets: [{ needle: "<input" }], messageIncludes: "missing aria-controls" },
  }, {
    id: `combobox-controls-${syntax}-closed-or-controlled`,
    title: "accepts a closed combobox, an unknown state, and an explicit controls reference",
    kind: "known-good",
    rationale: "A controls reference is required for an open popup, and the rule needs evidence of the open state.",
    source: wrap(`<input role="combobox" aria-expanded="false" />
<input role="combobox" />
<button role="combobox" aria-expanded="true" aria-controls="results">Choose</button>
<div role="listbox" id="results"></div>`),
    expected: { count: 0, offsets: [] },
  }];
  if (jsx) {
    cases.push({
      id: `combobox-controls-${syntax}-guard`,
      title: "reports the branch in which the combobox is open",
      kind: "known-bad",
      rationale: "The same stable binding makes aria-expanded true on the branch that returns the combobox.",
      source: `export default function Fixture({ open }) {
  return open && <input role="combobox" aria-expanded={open} aria-controls={open ? undefined : 'results'} />;
}`,
      expected: { count: 1, offsets: [{ needle: "<input" }] },
    }, {
      id: `combobox-controls-${syntax}-unknown-or-unrelated`,
      title: "allows unknown attributes, unopened popups, and unrelated guarded markup",
      kind: "ambiguous",
      rationale: "A spread may supply aria-controls, and unrelated branches do not establish this combobox is open.",
      source: `export default function Fixture({ open, other }) {
  const closed = false;
  const closedString = 'false';
  return <>
    <input role="combobox" aria-expanded={open} aria-owns="results" />
    <input role="combobox" aria-expanded={true} {...props} />
    <input role="combobox" aria-expanded={closed} aria-owns="closed-results" />
    <input role="combobox" aria-expanded={closedString} aria-owns="string-results" />
    <input role="combobox" aria-expanded={open} aria-owns="hidden-results" />
    {other && <div role="listbox" id="results" />}
    {closed && <div role="listbox" id="closed-results" />}
    {closedString && <div role="listbox" id="string-results" />}
    {open && <div hidden><div role="listbox" id="hidden-results" /></div>}
    {open && !open && <div role="listbox" id="results" />}
  </>;
}`,
      expected: { count: 0, offsets: [] },
    });
  }
  if (syntax === "vue") {
    cases.push({
      id: "combobox-controls-vue-open-bindings",
      title: "reports literal true and locally guarded Vue bindings",
      kind: "known-bad",
      rationale: "The literal and the direct v-if guard each establish the combobox is open.",
      source: wrap(`<input role="combobox" :aria-expanded="true" :aria-controls="null" />
<input role="combobox" v-if="open" :aria-expanded="open" />`),
      expected: { count: 2, offsets: [{ needle: "<input" }, { needle: "<input", occurrence: 1 }] },
    }, {
      id: "combobox-controls-vue-unknown-bindings",
      title: "allows Vue controls supplied by bindings and ambiguous open state",
      kind: "ambiguous",
      rationale: "A bound state has no known value and a binding can supply the controls reference.",
      source: wrap(`<input role="combobox" :aria-expanded="open" />
<input role="combobox" aria-expanded="true" v-bind="$attrs" />
<input role="combobox" :aria-expanded="true" :aria-controls="id" />`),
      expected: { count: 0, offsets: [] },
    });
  }
  if (syntax === "tsx") {
    // Reduced from Gutenberg URLInput at a9f8fbe94cdffd49bfbd8900ea969e737cf70fad.
    const gutenberg = `export default function URLInput({ showSuggestions, suggestions }) {
  const suggestionsListboxId = \`url-suggestions-\${useId()}\`;
  const inputProps = {
    type: 'text',
    role: 'combobox',
    'aria-expanded': showSuggestions,
    'aria-owns': suggestionsListboxId,
  };
  return <>
    <Control inputProps={inputProps} />
    {showSuggestions && suggestions.length > 0 && (
      <Suggestions suggestionsListboxId={suggestionsListboxId} />
    )}
  </>;
}
function Control({ inputProps }) {
  return <input {...inputProps} />;
}
function Suggestions({ suggestionsListboxId }) {
  const suggestionsListProps = { id: suggestionsListboxId, role: 'listbox' };
  return <div {...suggestionsListProps} />;
}`;
    cases.push({
      id: "combobox-controls-tsx-gutenberg-url-input",
      title: "reports the Gutenberg URL combobox when its suggestion popup opens",
      kind: "known-bad",
      rationale: "The input props declare the open state and legacy relation to the popup rendered under the matching condition.",
      source: gutenberg,
      expected: { count: 1, offsets: [{ needle: "<Control" }], messageIncludes: "missing aria-controls" },
    }, {
      id: "combobox-controls-tsx-gutenberg-url-input-corrected",
      title: "accepts Gutenberg's open popup when aria-controls supplies its id",
      kind: "known-good",
      rationale: "The open branch supplies the id of the popup through the required aria-controls attribute.",
      source: gutenberg.replace("'aria-owns': suggestionsListboxId", "'aria-controls': showSuggestions ? suggestionsListboxId : undefined"),
      expected: { count: 0, offsets: [] },
    }, {
      id: "combobox-controls-tsx-gutenberg-opaque-control",
      title: "allows combobox props on a local component that does not forward them",
      kind: "ambiguous",
      rationale: "Declaring a prop object does not establish that the object is used as rendered DOM props.",
      source: gutenberg.replace("<input {...inputProps} />", "<input />"),
      expected: { count: 0, offsets: [] },
    });
  }
  return cases;
}

function ariaHiddenFocusCases(syntax: RuleOracleSyntax): RuleOracleCase[] {
  const jsx = syntax === "jsx" || syntax === "tsx";
  const wrap = (markup: string) => jsx
    ? componentFixtureSource(syntax, `<>${markup}</>`)
    : syntax === "vue" ? `<template>\n${markup}\n</template>` : markup;
  const cases: RuleOracleCase[] = [{
    id: `aria-hidden-focus-${syntax}-native-and-explicit`,
    title: "reports hidden native and explicitly tabbable controls",
    kind: "known-bad",
    rationale: "ARIA hiding removes these elements from the accessibility tree while native semantics or tabindex leave them in the Tab order.",
    source: wrap(`<a href="" aria-hidden="true">Profile</a>
<div aria-hidden="true"><div aria-hidden="false"><button aria-disabled="true">Continue</button></div></div>
<i role="button" aria-hidden="true" tabindex="0">Toggle</i>
<details aria-hidden="true"><summary>Settings</summary><button>Collapsed</button></details>
<fieldset aria-hidden="true" disabled><legend><input /></legend><input /></fieldset>`),
    expected: {
      count: 5,
      offsets: [
        { needle: "<a " }, { needle: "<button " }, { needle: "<i " },
        { needle: "<summary>" }, { needle: "<input " },
      ],
      messageIncludes: "in the Tab order",
    },
  }, {
    id: `aria-hidden-focus-${syntax}-outside-tab-order`,
    title: "allows hidden controls excluded from the sequential focus order",
    kind: "known-good",
    rationale: "Native disabled state, hidden markup, inert subtrees, and negative tabindex remove these controls from the Tab order.",
    source: wrap(`<div aria-hidden="true">
  <button tabindex="-1">Pointer only</button>
  <input disabled />
  <input type="hidden" tabindex="0" />
  <div inert><button>Inert child</button></div>
  <div hidden><a href="/news">Hidden link</a></div>
  <fieldset disabled><input /></fieldset>
  <details><summary tabindex="-1">Options</summary><button>Collapsed</button></details>
  <dialog><button>Closed dialog</button></dialog>
  <a>No link target</a>
</div>`),
    expected: { count: 0, offsets: [] },
  }];
  if (syntax === "html") {
    // Reduced from the rendered Discourse DUserInfo at 0bfa69a809290321a69a96ce3b07ae3293c2a22a.
    cases.push({
      id: "aria-hidden-focus-html-discourse-avatar",
      title: "reports the keyboard-focusable Discourse avatar profile link",
      kind: "known-bad",
      rationale: "The avatar link has an href and is hidden from assistive technology while the adjacent visible username is a second link.",
      source: `<div class="user-info">
  <div class="user-image-inner"><a aria-hidden="true" data-user-card="example" href="/u/example"><img alt="" /></a></div>
  <div class="user-detail"><a href="/u/example">Example</a></div>
</div>`,
      expected: { count: 1, offsets: [{ needle: "<a aria-hidden" }] },
    });
    // Reduced from the signed-in Zulip sidebar at 4ea5f6378072e375fe1d4a5e20bcb37ae0f061d8.
    cases.push({
      id: "aria-hidden-focus-html-zulip-sidebar",
      title: "reports both keyboard-focusable Zulip sidebar toggles",
      kind: "known-bad",
      rationale: "Both sidebar icons explicitly use tabindex zero and have aria-hidden set to true.",
      source: `<div id="left-sidebar">
  <i id="toggle-top-left-navigation-area-icon" class="sidebar-heading-icon hidden-for-spectators" aria-hidden="true" tabindex="0" role="button"></i>
  <i id="toggle-direct-messages-section-icon" class="sidebar-heading-icon" aria-hidden="true" tabindex="0" role="button"></i>
</div>`,
      expected: {
        count: 2,
        offsets: [{ needle: '<i id="toggle-top-left' }, { needle: '<i id="toggle-direct' }],
      },
    }, {
      id: "aria-hidden-focus-html-inactive-markup",
      title: "ignores concealed styles and non-rendered markup",
      kind: "known-good",
      rationale: "Inline hidden styles, HTML templates, and raw-text markup do not expose interactive controls for sequential focus.",
      source: `<div aria-hidden="true">
  <div style="display: none"><a href="/x">Hidden</a></div>
  <div style="visibility: hidden"><button>Hidden</button></div>
  <div style="content-visibility: hidden"><button>Hidden</button></div>
  <template><button>Template</button></template>
  <script>const text = '<button aria-hidden="true">Example</button>';</script>
</div>`,
      expected: { count: 0, offsets: [] },
    });
    // Closed modal and overlay patterns from Zulip at 4ea5f6378072e375fe1d4a5e20bcb37ae0f061d8.
    cases.push({
      id: "aria-hidden-focus-html-css-closed-zulip-dialogs",
      title: "allows closed Zulip dialogs hidden by applicable CSS",
      kind: "known-good",
      rationale: "The closed modal is display-none, the closed overlay inherits hidden visibility, and the native dialog is closed.",
      source: `<style>
  .micromodal { display: none; }
  .micromodal.modal--opening, .micromodal.modal--open { display: block; }
  div.overlay { visibility: hidden; &.show { visibility: visible; } }
</style>
<div class="micromodal" aria-hidden="true"><div role="dialog"><button>Close modal</button></div></div>
<div class="overlay flex" role="dialog" aria-hidden="true"><a href="/about">About</a></div>
<dialog tabindex="0" aria-hidden="true"><button>Close dialog</button></dialog>`,
      expected: { count: 0, offsets: [] },
    }, {
      id: "aria-hidden-focus-html-css-open-or-unproven-dialogs",
      title: "reports open or potentially visible dialogs with hidden-ARIA controls",
      kind: "known-bad",
      rationale: "An active class, an explicit visibility override, a conditional stylesheet override, and missing CSS evidence all leave focus possible.",
      source: `<style>
  .modal { display: none; }
  .modal.open { display: block; }
  .overlay { visibility: hidden; &.show { visibility: visible; } }
  .maybe { display: none; }
  @media (min-width: 10px) { .maybe { display: block; } }
</style>
<div class="modal open" aria-hidden="true"><button id="modal-active">Close</button></div>
<div class="modal" aria-hidden="true" style="display: block"><button id="inline-active">Close</button></div>
<div class="overlay show" aria-hidden="true"><a id="overlay-active" href="/about">About</a></div>
<div class="overlay" aria-hidden="true"><button id="child-visible" style="visibility: visible">Save</button></div>
<div class="maybe" role="dialog" aria-hidden="true"><button id="media-dependent">Save</button></div>
<div role="dialog" aria-hidden="true"><button id="unproven">Save</button></div>`,
      expected: {
        count: 6,
        offsets: ["modal-active", "inline-active", "overlay-active", "child-visible", "media-dependent", "unproven"]
          .map(id => ({ needle: id === "overlay-active" ? `<a id="${id}"` : `<button id="${id}"` })),
      },
    }, {
      id: "aria-hidden-focus-html-script-embedded-css",
      title: "ignores stylesheet markup stored in an HTML script",
      kind: "known-bad",
      rationale: "A CSS declaration inside a script string does not hide the visible control.",
      source: `<script>const text = '<style>.dialog { display: none; }</style>';</script>
<div class="dialog" aria-hidden="true"><button>Save</button></div>`,
      expected: { count: 1, offsets: [{ needle: "<button>" }] },
    });
  }
  if (jsx) {
    cases.push({
      id: `aria-hidden-focus-${syntax}-unknown-focus`,
      title: "allows ambiguous or concealed controls in JSX",
      kind: "ambiguous",
      rationale: "Dynamic attributes, spreads, and unresolved component children can change whether the control is rendered in the Tab order.",
      source: wrap(`<div aria-hidden={true}>
  <button tabIndex={order}>Unknown tab index</button>
  <input disabled={mayDisable} />
  <a href={link}>Unknown destination</a>
  <button {...props}>Unresolved attributes</button>
  <Widget><button>Unresolved placement</button></Widget>
  <div style={{ display: 'none' }}><button>Hidden by style</button></div>
  <div style={maybeHidden}><button>Unknown style</button></div>
  <button tabIndex={-1}>Pointer only</button>
  <input type="radio" name="group" />
</div>`),
      expected: { count: 0, offsets: [] },
    }, {
      id: `aria-hidden-focus-${syntax}-visible-style`,
      title: "reports a hidden-ARIA button with styling unrelated to visibility",
      kind: "known-bad",
      rationale: "The inline style changes color only, and the explicit zero tabindex remains a sequential tab stop.",
      source: wrap(`<button aria-hidden={true} tabIndex={0} style={{ color }}>Save</button>`),
      expected: { count: 1, offsets: [{ needle: "<button" }] },
    });
  }
  if (syntax === "vue") {
    cases.push({
      id: "aria-hidden-focus-vue-static-bindings",
      title: "reports statically hidden and tabbable controls in Vue",
      kind: "known-bad",
      rationale: "Literal bindings provide both an aria-hidden value and sequential focus evidence.",
      source: wrap(`<div :aria-hidden="true"><i :tabindex="0" role="button">Toggle</i></div>
<button v-bind:aria-hidden="'true'" :disabled="false">Save</button>`),
      expected: { count: 2, offsets: [{ needle: "<i " }, { needle: "<button " }] },
    }, {
      id: "aria-hidden-focus-vue-unknown-bindings",
      title: "allows controls whose visibility or tab order can change through bindings",
      kind: "ambiguous",
      rationale: "Visibility, attribute spreads and unresolved bound state can prevent entry into the Tab order.",
      source: wrap(`<div aria-hidden="true">
  <button :disabled="disabled">Unknown disabled state</button>
  <a :href="link">Unknown destination</a>
  <button v-bind="$attrs">Unresolved attributes</button>
  <button :[property]="value">Unresolved binding</button>
  <button v-show="open">Unknown visibility</button>
  <Widget><button>Unresolved placement</button></Widget>
  <button :tabindex="-1">Pointer only</button>
</div>`),
      expected: { count: 0, offsets: [] },
    });
  }
  return cases;
}

function ariaAuthoringCases(syntax: RuleOracleSyntax, check: "names" | "roles"): RuleOracleCase[] {
  const wrap = (markup: string) => syntax === "vue" ? `<template>${markup}</template>`
    : syntax === "html" ? markup : componentFixtureSource(syntax, markup);
  const cases: RuleOracleCase[] = check === "names" ? [
    {
      id: `aria-attribute-name-${syntax}-typo`,
      title: "reports a misspelled ARIA attribute name",
      kind: "known-bad",
      rationale: "An unknown attribute does not communicate the intended ARIA property, even if its value is valid.",
      source: wrap(syntax === "vue" ? `<button :aria-lable="message">Save</button>`
        : `<button aria-lable="Save">Save</button>`),
      expected: { count: 1, offsets: [{ needle: "<button" }], messageIncludes: "Unknown ARIA attribute" },
    },
    {
      id: `aria-attribute-name-${syntax}-known`,
      title: "allows recognized, deprecated and newer ARIA names",
      kind: "known-good",
      rationale: "Attribute recognition is independent of support, value validity and deprecation.",
      source: wrap(`<div aria-label="Save" aria-dropeffect="none" aria-colindextext="A" data-aria-lable="Save"></div>`),
      expected: { count: 0, offsets: [] },
    },
  ] : [
    {
      id: `aria-role-${syntax}-invalid`,
      title: "reports unknown-only and abstract role values",
      kind: "known-bad",
      rationale: "Unknown-only lists give no concrete ARIA role, and authors cannot use abstract roles.",
      source: wrap(`<div>${syntax === "vue" ? `<span :role="'buton'" />` : `<span role="buton" />`}
        <button role="widget button">Save</button></div>`),
      expected: { count: 2, offsets: [{ needle: "<span" }, { needle: "<button" }] },
    },
    {
      id: `aria-role-${syntax}-fallback`,
      title: "allows concrete fallbacks and recognized module roles",
      kind: "known-good",
      rationale: "Browsers can use a recognized concrete fallback in a role list.",
      source: wrap(`<div><span role="future-role button" /><span role="doc-pageheader" /><svg role="graphics-document" />
        <span role="" /></div>`),
      expected: { count: 0, offsets: [] },
    },
    {
      id: `aria-role-${syntax}-invalid-native-overrides`,
      title: "reports invalid overrides even when the role token is recognized",
      kind: "known-bad",
      rationale: "A concrete role must still be permitted on the host element.",
      source: wrap(`<div><button role="future-role heading button">Save</button>
        <a href="" role="heading">Help</a><select multiple role="menu"><option>Choice</option></select>
        <input type="checkbox" role="button" /></div>`),
      expected: { count: 4, offsets: [{ needle: "<button" }, { needle: "<a " }, { needle: "<select" }, { needle: "<input" }], messageIncludes: "not allowed" },
    },
    {
      id: `aria-role-${syntax}-permitted-native-overrides`,
      title: "allows valid overrides and preserves unresolved host context",
      kind: "known-good",
      rationale: "An anchor without href can take a heading role. A native checkbox can expose a toggle button when aria-pressed is present.",
      source: wrap(`<div><button role="tab">Settings</button><a role="heading" aria-level="2">Help</a>
        <input type="checkbox" role="button" aria-pressed="false" />
        <select role="menu"><button><span>Choice</span></button><option>Choice</option></select>
        <h2 role="doc-subtitle">Overview</h2></div>`),
      expected: { count: 0, offsets: [] },
    },
  ];
  if (check === "roles" && (syntax === "html" || syntax === "vue")) {
    cases.push({
      id: `aria-roles-${syntax}-dotted-component`, title: "does not treat a dotted component as its native tag prefix",
      kind: "ambiguous", rationale: "A dotted component name can render a different native element.",
      source: wrap(`<menu.item role="button">Choose</menu.item>`),
      expected: { count: 0, offsets: [] },
    });
  }
  if (check === "roles" && (syntax === "jsx" || syntax === "tsx")) {
    cases.push({
      id: `aria-roles-${syntax}-gutenberg-editable-heading`, title: "reports Gutenberg's textbox override on an editable heading",
      kind: "known-bad", rationale: "An editable heading is still an h1 host element, which does not allow a textbox role.",
      source: wrap(`<h1 contentEditable={!isPreview} aria-label={placeholder} role="textbox" aria-multiline="true" />`),
      expected: { count: 1, offsets: [{ needle: "<h1" }], messageIncludes: 'Role "textbox"' },
    });
  }
  if (syntax === "vue") {
    cases.push({
      id: `aria-authoring-${check}-vue-boundary`, title: "leaves dynamic attributes and component props unresolved",
      kind: "ambiguous", rationale: "The DOM role or attribute name depends on Vue component output or a dynamic binding.",
      source: wrap(`<div><Control role="internalRole" aria-internal="value" /><span :[aria-lable]="label" :role="role" /></div>`),
      expected: { count: 0, offsets: [] },
    });
  } else if (check === "roles" && syntax !== "html") {
    cases.push({
      id: `aria-authoring-roles-${syntax}-spread`, title: "respects JSX attribute application order",
      kind: "ambiguous", rationale: "An opaque later spread can replace the role. An explicit trailing role wins over a spread.",
      source: wrap(`<div><span role="invalid" {...props} /><button {...props} role={\`buton\`}>Save</button></div>`),
      expected: { count: 1, offsets: [{ needle: "<button" }] },
    });
  }
  return cases;
}

function ariaWidgetCases(syntax: RuleOracleSyntax, compatibility: boolean): RuleOracleCase[] {
  const wrap = (markup: string) => syntax === "vue" ? `<template>${markup}</template>`
    : syntax === "html" ? markup : componentFixtureSource(syntax, markup);
  if (compatibility) return [
    {
      id: `aria-allowed-attr-${syntax}-incompatible`, title: "reports role-specific states on incompatible roles",
      kind: "known-bad", rationale: "An explicit button role cannot use aria-checked, and a switch does not support aria-selected.",
      source: wrap(`<div><span role="button" aria-checked="true">Save</span>${syntax === "vue"
        ? `<button :role="'switch'" :aria-selected="true">Enable</button>`
        : `<button role="switch" aria-selected="true">Enable</button>`}</div>`),
      expected: { count: 2, offsets: [{ needle: "<span" }, { needle: "<button" }] },
    },
    {
      id: `aria-allowed-attr-${syntax}-compatible`, title: "preserves supported states and global attributes",
      kind: "known-good", rationale: "The first recognized role determines support. Global attributes and unsupported rule scopes remain clear.",
      source: wrap(`<div><span role="future-role switch button" aria-checked="true" aria-label="Enable" />
        <button role="tab" aria-selected="false" aria-controls="panel">Settings</button>
        <span role="gridcell" aria-colindex="2">Data</span><button aria-pressed="true">Implicit</button>
        <input type="checkbox" aria-readonly="true" /><select size="3" aria-orientation="vertical"><option>Choice</option></select></div>`),
      expected: { count: 0, offsets: [] },
    },
    {
      id: `aria-allowed-attr-${syntax}-implicit-roles`, title: "checks role-specific states on resolved implicit roles",
      kind: "known-bad", rationale: "Native buttons, radio inputs, and single selects have known roles that constrain their states.",
      source: wrap(`<div><button aria-checked="true">Save</button><input type="radio" aria-selected="true" />
        <select aria-pressed="true"><option>Choice</option></select><h2 aria-selected="true">Overview</h2></div>`),
      expected: { count: 4, offsets: [{ needle: "<button" }, { needle: "<input" }, { needle: "<select" }, { needle: "<h2" }] },
    },
    {
      id: `aria-allowed-attr-${syntax}-native-context`, title: "leaves uncertain host variants and invalid overrides to other checks",
      kind: "ambiguous", rationale: "A datalist target or unknown form control binding can change a native role. Invalid overrides are reported by the role rule.",
      source: wrap(`<div><input list="choices" aria-pressed="true" /><button role="heading" aria-selected="true">Save</button>
        ${syntax === "vue" ? '<select :multiple="setting" :size="size" aria-pressed="true"></select>'
        : syntax === "html" ? '<select size="{{size}}" aria-pressed="true"></select>'
          : '<select multiple={setting} size={size} aria-pressed="true"></select>'}</div>`),
      expected: { count: 0, offsets: [] },
    },
    {
      id: `aria-allowed-attr-${syntax}-ambiguous`, title: "leaves unresolved role or attribute values clear",
      kind: "ambiguous", rationale: "The binding, interpolation, or trailing spread might remove the conflicting state or change the role.",
      source: wrap(syntax === "html" ? `<span role="{{widgetRole}}" aria-checked="true">Save</span>`
        : syntax === "vue" ? `<span role="button" :aria-checked="maybeChecked">Save</span>`
          : `<span role="button" aria-checked={null} {...props}>Save</span>`),
      expected: { count: 0, offsets: [] },
    },
  ];
  return [
    {
      id: `aria-widget-name-${syntax}-nameless`, title: "reports unnamed custom toggle controls and tabs",
      kind: "known-bad", rationale: "A decorative icon and an ARIA description provide no accessible name.",
      source: wrap(`<div><span role="switch" aria-checked="false"><svg aria-hidden="true"><path /></svg></span>
        <div role="tab" aria-describedby="description" />
        <span role="option" aria-selected="false" aria-label=" " /></div>`),
      expected: { count: 3, offsets: [{ needle: '<span role="switch"' }, { needle: '<div role="tab"' }, { needle: '<span role="option"' }] },
    },
    {
      id: `aria-widget-name-${syntax}-named`, title: "preserves text, possible references, and native name checks",
      kind: "known-good", rationale: "Text, labels, hidden reference targets, titles, and SVG title elements can all supply names.",
      source: wrap(`<div><span role="checkbox">Enable alerts</span><span role="radio" aria-label="Day" />
        <span role="tab" aria-labelledby="tab-name" /><span id="tab-name" hidden>Settings</span>
        <span role="option" title="Stockholm" /><span role="switch"><svg><title>Subscribe</title></svg></span>
        <button role="tab" /><div aria-hidden="true"><span role="checkbox" /></div></div>`),
      expected: { count: 0, offsets: [] },
    },
    {
      id: `aria-widget-name-${syntax}-ambiguous`, title: "allows dynamic names and children",
      kind: "ambiguous", rationale: "Runtime children and attributes can provide names that source cannot resolve.",
      source: wrap(syntax === "html" ? `<span role="switch" aria-labelledby="other-file" />`
        : syntax === "vue" ? `<div><span role="switch"><slot /></span><span role="tab" :aria-label="label" /></div>`
          : `<div><span role="switch" children={label} /><span role="tab">{maybeLabel}</span><span role="radio"><Icon /></span></div>`),
      expected: { count: 0, offsets: [] },
    },
  ];
}

function autocompleteCases(syntax: RuleOracleSyntax): RuleOracleCase[] {
  const wrap = (markup: string) => syntax === "vue" ? `<template>${markup}</template>`
    : syntax === "html" ? markup : componentFixtureSource(syntax, markup);
  return [
    {
      id: `autocomplete-${syntax}-invalid`, title: "reports invalid literal autofill tokens",
      kind: "known-bad", rationale: "Password is not a field token. Contact hints and field tokens have a defined order.",
      source: wrap(`<div><input type="password" autocomplete="password" />
        <input type="hidden" autocomplete="off" /><input autocomplete="webauthn" />
        <select autocomplete="email webauthn"></select>
        <textarea autocomplete="home name" /><form autocomplete="username"></form></div>`),
      expected: { count: 6, offsets: [{ needle: '<input type="password"' }, { needle: '<input type="hidden"' },
        { needle: '<input autocomplete="webauthn"' }, { needle: "<select" }, { needle: "<textarea" }, { needle: "<form" }] },
    },
    {
      id: `autocomplete-${syntax}-valid`, title: "allows standard tokens and ordering",
      kind: "known-good", rationale: "The ordered detail tokens may include an autofill section, contact hint, and credential suffix.",
      source: wrap(`<form autocomplete="OFF"><input type="password" autocomplete="new-password" />
        <input autocomplete="SECTION-work shipping work Tel" />
        <input autocomplete="username webauthn" />
        <input type="hidden" autocomplete="transaction-currency" /><textarea autocomplete="street-address" />
        <span aria-autocomplete="none" /></form>`),
      expected: { count: 0, offsets: [] },
    },
    {
      id: `autocomplete-${syntax}-dynamic`, title: "leaves unresolved values and component props clear",
      kind: "ambiguous", rationale: "A dynamic value or component prop alone does not establish an invalid rendered attribute.",
      source: wrap(syntax === "html" ? `<input autocomplete="{{field}}" />` : syntax === "vue"
        ? `<div><input :autocomplete="field" /><VInput autocomplete="password" /></div>`
        : `<div><input autoComplete={field} /><Input autoComplete="password" /><input autoComplete={null} /></div>`),
      expected: { count: 0, offsets: [] },
    },
  ];
}

function dialogNameCases(syntax: RuleOracleSyntax): RuleOracleCase[] {
  const wrap = (markup: string) => syntax === "vue" ? `<template>${markup}</template>`
    : syntax === "html" ? markup : componentFixtureSource(syntax, markup);
  const open = syntax === "vue" ? ':open="true"' : syntax === "html" ? "open" : "open={true}";
  return [
    {
      id: `dialog-name-${syntax}-open`, title: "reports open dialogs with unnamed accessibility nodes",
      kind: "known-bad", rationale: "A visible heading, as in Immich's purchase panel, does not name its containing dialog.",
      source: wrap(`<div><dialog ${open}><h1>Purchase information</h1></dialog>
        <div role="alertdialog" aria-describedby="reason"><p id="reason">Proceed?</p></div></div>`),
      expected: { count: 2, offsets: [{ needle: "<dialog" }, { needle: '<div role="alertdialog"' }] },
    },
    {
      id: `dialog-name-${syntax}-named-or-closed`, title: "allows named dialogs and leaves closed dialogs clear",
      kind: "known-good", rationale: "Names can come from attributes or references. Closed, inert and hidden dialogs are excluded.",
      source: wrap(`<div><dialog open aria-labelledby="heading"><h2 id="heading">Purchase information</h2></dialog>
        <dialog><div role="dialog">Closed ancestor</div></dialog><div inert=""><dialog open /></div>
        <div aria-hidden="true"><div role="alertdialog" /></div><div role="dialog" aria-label="Settings" />
        <dialog open title="Details" /><div role="dialog" popover="" /></div>`),
      expected: { count: 0, offsets: [] },
    },
    {
      id: `dialog-name-${syntax}-unresolved`, title: "allows possible accessible names and unknown open state",
      kind: "ambiguous", rationale: "A composed or runtime name can supply a name. An unknown open state can keep a native dialog closed.",
      source: wrap(syntax === "html" ? `<dialog open aria-labelledby="other-file"></dialog>`
        : syntax === "vue" ? `<div><dialog :open="isOpen" /><dialog open :aria-label="name" /><Dialog role="dialog" /></div>`
          : `<div><dialog open={isOpen} /><dialog open aria-label={label} /><Dialog role="dialog" /></div>`),
      expected: { count: 0, offsets: [] },
    },
  ];
}

function hoverKeyboardCases(syntax: "jsx" | "tsx"): RuleOracleCase[] {
  const component = (trigger: string, child: string) => `import { useState } from "react";
export function Help() {
  const [shown, setShown] = useState(false);
  return <button ${trigger}>Details ${child}</button>;
}`;
  const mouse = "onMouseEnter={() => setShown(true)} onMouseLeave={() => setShown(false)}";
  return [
    {
      id: `hover-keyboard-${syntax}-content`, title: "reports content revealed solely by hover",
      kind: "known-bad", rationale: "Only the pointer handler can change the state that renders the detail.",
      source: component(mouse, "{shown && <span>Last run: today</span>}"),
      expected: { count: 1, offsets: [{ needle: "<button" }] },
    },
    {
      id: `hover-keyboard-${syntax}-hidden-property`, title: "reports content revealed by removing the hidden attribute",
      kind: "known-bad", rationale: "The hover state is the only way to remove the hidden attribute.",
      source: component(mouse, '<span className="detail" hidden={!shown}>Last run: today</span>'),
      expected: { count: 1, offsets: [{ needle: "<button" }] },
    },
    {
      id: `hover-keyboard-${syntax}-focus-alternative`, title: "allows a keyboard focus path",
      kind: "known-good", rationale: "The focus handler reveals the same content.",
      source: component(`${mouse} onFocus={() => setShown(true)} onBlur={() => setShown(false)}`,
        "{shown && <span>Last run: today</span>}"),
      expected: { count: 0, offsets: [] },
    },
    {
      id: `hover-keyboard-${syntax}-unknown-intent`, title: "leaves cosmetic hover states clear",
      kind: "ambiguous", rationale: "A class change without a stylesheet does not prove that content becomes visible.",
      source: component(mouse, '<span className={shown ? "bright" : "neutral"}>Status</span>'),
      expected: { count: 0, offsets: [] },
    },
  ];
}

function activeDescendantFocusCases(syntax: RuleOracleSyntax): RuleOracleCase[] {
  const wrap = (markup: string) => syntax === "vue" ? `<template>${markup}</template>`
    : syntax === "html" ? markup : componentFixtureSource(syntax, markup);
  const negativeTabindex = syntax === "jsx" || syntax === "tsx" ? "tabIndex={-1}" : 'tabindex="-1"';
  return [
    {
      id: `active-descendant-focus-${syntax}-nonfocusable`, title: "reports unfocusable active-descendant hosts",
      kind: "known-bad", rationale: "DOM focus stays on the element carrying aria-activedescendant.",
      source: wrap('<div role="listbox" aria-activedescendant="first"><span id="first" role="option">First</span></div>'),
      expected: { count: 1, offsets: [{ needle: "<div" }], messageIncludes: "cannot receive focus" },
    },
    {
      id: `active-descendant-focus-${syntax}-focusable`, title: "allows both native and programmatic focus",
      kind: "known-good", rationale: "A negative tabindex permits programmatic focus, and inputs can receive focus natively.",
      source: wrap(`<div><div role="menu" ${negativeTabindex} aria-activedescendant="option"></div>
        <input role="combobox" aria-activedescendant="suggestion" />
        <div role="grid" tabindex="0" aria-activedescendant="cell"></div></div>`),
      expected: { count: 0, offsets: [] },
    },
    {
      id: `active-descendant-focus-${syntax}-inactive`, title: "leaves inactive and unresolved hosts clear",
      kind: "ambiguous", rationale: "A hidden widget or an unresolved focus attribute may be managed by its render state.",
      source: wrap(`<div><div hidden=""><div role="grid" aria-activedescendant="cell"></div></div>
        <div role="listbox" aria-activedescendant="" />
        ${syntax === "html" ? '<div role="menu" tabindex="{{focus}}" aria-activedescendant="item"></div>'
          : syntax === "vue" ? '<div role="menu" :tabindex="focus" :aria-activedescendant="item" />'
            : '<div role="menu" tabIndex={focus} aria-activedescendant={item} />'}</div>`),
      expected: { count: 0, offsets: [] },
    },
  ];
}

function openListboxCases(syntax: RuleOracleSyntax): RuleOracleCase[] {
  const wrap = (markup: string) => syntax === "vue" ? `<template>${markup}</template>`
    : syntax === "html" ? markup : componentFixtureSource(syntax, markup);
  const popup = (contents = "", attrs = "") => `<div id="search-results" role="listbox" ${attrs}>${contents}</div>`;
  const field = (open: boolean) => `<input role="combobox" aria-expanded="${open}" aria-controls="search-results" />`;
  return [
    {
      id: `open-listbox-${syntax}-empty`, title: "reports an expanded popup with filter buttons and zero options",
      kind: "known-bad", rationale: "Filter buttons do not supply the options required by a listbox.",
      source: wrap(`<main>${field(true)}${popup("<button>Type</button><button>Search</button>")}</main>`),
      expected: { count: 1, offsets: [{ needle: '<div id="search-results"' }], messageIncludes: "Open listbox has no options" },
    },
    {
      id: `open-listbox-${syntax}-closed`, title: "allows a mounted closed listbox",
      kind: "known-good", rationale: "A closed popup can be empty.",
      source: wrap(`<main>${field(false)}${popup()}</main>`),
      expected: { count: 0, offsets: [] },
    },
    {
      id: `open-listbox-${syntax}-busy`, title: "allows a busy widget to load its options",
      kind: "known-good", rationale: "A containing element marked busy can be waiting for options.",
      source: wrap(`<main aria-busy="true">${field(true)}${popup()}</main>`),
      expected: { count: 0, offsets: [] },
    },
    {
      id: `open-listbox-${syntax}-grouped`, title: "accepts options inside a group",
      kind: "known-good", rationale: "An option can belong to a group owned by the listbox.",
      source: wrap(`<main>${field(true)}${popup('<div role="group" aria-label="Recent"><span role="option" aria-selected="true">Cats</span></div>')}</main>`),
      expected: { count: 0, offsets: [] },
    },
    {
      id: `open-listbox-${syntax}-owned`, title: "allows external option ownership",
      kind: "ambiguous", rationale: "ARIA ownership can bring external or generated options into the listbox.",
      source: wrap(`<main>${field(true)}${popup("", 'aria-owns="possible-option"')}</main>`),
      expected: { count: 0, offsets: [] },
    },
  ];
}

function viewportZoomCases(syntax: RuleOracleSyntax): RuleOracleCase[] {
  const wrap = (markup: string) => syntax === "vue" ? `<template>\n  ${markup}\n</template>`
    : syntax === "html" ? `<!doctype html>\n<html><head>\n  ${markup}\n</head></html>`
      : componentFixtureSource(syntax, markup);
  const viewport = (content: string) => `<meta name="viewport" content="${content}" />`;
  const caseFor = (id: string, title: string, markup: string, kind: RuleOracleCase["kind"], rationale: string): RuleOracleCase => ({
    id: `viewport-${syntax}-${id}`, title, source: wrap(markup), kind, rationale,
    expected: kind === "known-bad"
      ? { count: 1, offsets: [{ needle: "<meta " }], messageIncludes: "zoom below 200%" }
      : { count: 0, offsets: [] },
  });
  const cases = [
    caseFor("maximum-scale", "reports a viewport cap below two", viewport("width=device-width; MAXIMUM-SCALE = 1.99"),
      "known-bad", "A numeric maximum below two limits viewport zoom below 200%."),
    caseFor("two-times", "allows a viewport cap at two", viewport("initial-scale=1, maximum-scale=2"),
      "known-good", "The viewport allows zoom up to 200% when user scaling is enabled."),
    caseFor("scaling-disabled", "reports user scaling disabled even with no maximum", viewport("width=device-width, user-scalable=0"),
      "known-bad", "A numeric zero disables user scaling independently of maximum-scale."),
    caseFor("override", "uses the final directive for each key", viewport("maximum-scale=1, user-scalable=no, maximum-scale=2, user-scalable=yes"),
      "known-good", "Later directives replace earlier values for the same keys."),
    caseFor("non-viewport", "ignores directives in unrelated metadata", '<meta name="description" content="user-scalable=no" />',
      "known-good", "Only viewport metadata controls page zoom."),
  ];
  if (syntax === "html") {
    // Immich web/src/app.html at 257be695f5b6cdb88fddf3c3ad13cada6c53df15.
    const immich = "width=device-width, initial-scale=1, maximum-scale=1";
    // Zulip templates/zerver/app/index.html at 4ea5f6378072e375fe1d4a5e20bcb37ae0f061d8.
    const zulip = "width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no{% if is_firefox_android %}, interactive-widget=resizes-content{% endif %}";
    cases.push(
      caseFor("immich", "reports the Immich app viewport", viewport(immich),
        "known-bad", "Immich explicitly sets maximum-scale to one in its HTML document."),
      caseFor("immich-repaired", "allows Immich's initial scale after the cap is removed",
        viewport(immich.replace(", maximum-scale=1", "")),
        "known-good", "An initial scale of one allows user zoom when no restrictive maximum is present."),
      caseFor("zulip", "reports the Zulip template viewport before rendering", viewport(zulip),
        "known-bad", "Both outcomes of the Firefox Android conditional leave user scaling disabled."),
      caseFor("zulip-firefox", "reports the Zulip viewport rendered with the Android Firefox setting",
        viewport(zulip.replace(/\{% (?:if is_firefox_android|endif) %\}/g, "")),
        "known-bad", "The interactive-widget directive leaves both zoom restrictions intact."),
      caseFor("zulip-other-browser", "reports the Zulip viewport rendered without the Android Firefox setting",
        viewport(zulip.replace(/\{% if is_firefox_android %\}.*?\{% endif %\}/, "")),
        "known-bad", "Without the optional interactive-widget directive, both zoom restrictions still apply."),
      caseFor("zulip-repaired", "allows Zulip's viewport with the zoom restrictions removed",
        viewport(zulip.replace(", maximum-scale=1.0, user-scalable=no", "")),
        "known-good", "The optional keyboard viewport policy can remain after user zoom is enabled."),
      caseFor("conditional-override", "defers if a template branch may allow zoom",
        viewport("maximum-scale=1{% if regular_zoom %}, maximum-scale=2{% endif %}"),
        "ambiguous", "A template branch can override the source cap with a value that permits 200% zoom."),
      caseFor("inactive-template", "ignores an inert template's viewport declaration", `<template>${viewport(immich)}</template>`,
        "known-good", "A meta element inside an inert template does not affect the current viewport."),
    );
  } else {
    const dynamic = syntax === "vue" ? '<meta name="viewport" :content="settings" />'
      : '<meta name="viewport" content={settings} />';
    const literal = syntax === "vue" ? `<meta name="viewport" :content="'maximum-scale=1'" />`
      : '<meta name="viewport" content={"maximum-scale=1"} />';
    cases.push(
      caseFor("dynamic-content", "defers viewport content supplied dynamically", dynamic,
        "ambiguous", "A runtime value can enable or disable zoom and cannot be resolved from this declaration."),
      caseFor("bound-literal", "reports a static viewport content expression", literal,
        "known-bad", "A literal expression produces the same zoom cap as a direct content attribute."),
    );
  }
  return cases;
}

function ariaParentCases(syntax: RuleOracleSyntax): RuleOracleCase[] {
  const wrap = (markup: string) => syntax === "vue" ? `<template>${markup}</template>`
    : syntax === "html" ? markup : componentFixtureSource(syntax, markup);
  const tab = '<button role="tab" id="settings-tab">Settings</button>';
  const option = '<div role="option">Large</div>';
  const fixture = (id: string, title: string, markup: string, rationale: string, needle?: string): RuleOracleCase => ({
    id: `aria-parent-${syntax}-${id}`, title, source: wrap(markup), rationale,
    kind: needle ? "known-bad" : "known-good",
    expected: { count: needle ? 1 : 0, offsets: needle ? [{ needle }] : [] },
  });
  return [
    fixture("tab-group", "reports a group between a tablist and its tab",
      `<div role="tablist"><div role="group">${tab}</div></div>`,
      "A semantic group is an unsupported immediate role in the tab's ownership chain.", tab),
    fixture("transparent-wrapper", "accepts a tab through a generic wrapper",
      `<div role="tablist"><div><span>${tab}</span></div></div>`,
      "Generic wrappers do not introduce a semantic parent that interrupts the tablist."),
    fixture("owned-tab", "accepts a tab explicitly owned by a tablist",
      `<main><div role="tablist" aria-owns="other settings-tab"></div><div role="group">${tab}</div></main>`,
      "A tablist can own a tab through an ID reference across separate DOM branches."),
    fixture("option-group", "accepts listbox options under an option group",
      `<div role="listbox"><div role="group">${option}</div></div>`,
      "A group under a listbox provides a valid option context."),
    fixture("option-wrong-parent", "reports an option under the wrong semantic container",
      `<main><div role="group">${option}</div></main>`,
      "An option group needs a listbox parent to supply the option's required context.", option),
    fixture("hidden", "defers an inactive tab", `<div role="group" aria-hidden="true">${tab}</div>`,
      "Hidden tab markup is excluded from the accessibility tree."),
  ];
}

function listboxControlCases(syntax: RuleOracleSyntax): RuleOracleCase[] {
  const wrap = (markup: string) => syntax === "vue" ? `<template>${markup}</template>`
    : syntax === "html" ? markup : componentFixtureSource(syntax, markup);
  const options = '<div role="group"><div role="option" aria-selected="true">Cats</div></div>';
  const box = (children: string) => `<div role="listbox" id="results">${options}${children}</div>`;
  const button = "<div><button>Filters</button></div>";
  const fixture = (id: string, title: string, markup: string, rationale: string, reported = false): RuleOracleCase => ({
    id: `listbox-controls-${syntax}-${id}`, title, source: wrap(markup), rationale,
    kind: reported ? "known-bad" : "known-good",
    expected: { count: reported ? 1 : 0, offsets: reported ? [{ needle: '<div role="listbox"' }] : [] },
  });
  return [
    fixture("button", "reports a button next to options", box(button),
      "A listbox with valid options still cannot contain an independent filter button.", true),
    fixture("link", "reports a link in an option group", box('<div role="group"><a href="/more">More</a></div>'),
      "Grouping does not make an independent link an option.", true),
    fixture("outside", "accepts a sibling toolbar", `<main>${box("")}${button}</main>`,
      "Independent controls can sit next to the listbox."),
    fixture("option-role", "allows a button authored as an option", box('<button role="option" aria-selected="false">Dogs</button>'),
      "The explicit option role determines how the element is exposed."),
    fixture("hidden", "ignores a hidden control", box('<div aria-hidden="true"><button>Filters</button></div>'),
      "A hidden branch does not contribute exposed controls to the listbox."),
    fixture("closed", "ignores a collapsed popup", `<main><button aria-controls="results" aria-expanded="false">Search</button>${box(button)}</main>`,
      "The inactive listbox may stay mounted after the controller closes it."),
  ];
}

export const RULE_ORACLE_MATRIX = defineRuleOracleMatrix({
  requireSectionHeading: allSyntaxes(),
  enforceHeadingOrder: allSyntaxes(),
  singleH1: allSyntaxes(),
  requireAltText: {
    html: applicable(...requireAltTextCases.html),
    jsx: applicable(...requireAltTextCases.jsx),
    tsx: applicable(...requireAltTextCases.tsx),
    vue: applicable(...requireAltTextCases.vue),
  },
  requireLabelForFormControls: allSyntaxes(),
  enforceListNesting: allSyntaxes(),
  requireLinkText: allSyntaxes(),
  requireTableCaption: allSyntaxes(),
  preventEmptyInlineTags: allSyntaxes(),
  requireHrefOnAnchors: allSyntaxes(),
  requireButtonText: allSyntaxes(),
  requireIframeTitle: allSyntaxes(),
  requireHtmlLang: htmlDocumentRule(),
  requireImageInputAlt: allSyntaxes(),
  requireNavLinks: allSyntaxes(),
  uniqueIds: allSyntaxes(),
  noTabindexGreaterThanZero: allSyntaxes(),
  preventZemdomuPlaceholders: allSyntaxes(),
  requireDocumentTitle: htmlDocumentRule(),
  requireSingleMain: htmlDocumentRule(),
  ariaValidAttrValue: allSyntaxes(),
  requirePageH1: composedPageRule(),
  noNestedInteractive: {
    html: applicable(...nestedCases('html')), jsx: applicable(...nestedCases('jsx')),
    tsx: applicable(...nestedCases('tsx')), vue: applicable(...nestedCases('vue')),
  },
  validAriaReferences: composedPageRule(),
  requireAriaChecked: {
    html: applicable(...ariaCheckedCases("html")),
    jsx: applicable(...ariaCheckedCases("jsx")),
    tsx: applicable(...ariaCheckedCases("tsx")),
    vue: applicable(...ariaCheckedCases("vue")),
  },
  requireComboboxAriaControls: {
    html: applicable(...comboboxControlsCases("html")),
    jsx: applicable(...comboboxControlsCases("jsx")),
    tsx: applicable(...comboboxControlsCases("tsx")),
    vue: applicable(...comboboxControlsCases("vue")),
  },
  ariaHiddenFocus: {
    html: applicable(...ariaHiddenFocusCases("html")),
    jsx: applicable(...ariaHiddenFocusCases("jsx")),
    tsx: applicable(...ariaHiddenFocusCases("tsx")),
    vue: applicable(...ariaHiddenFocusCases("vue")),
  },
  ariaValidAttr: {
    html: applicable(...ariaAuthoringCases("html", "names")), jsx: applicable(...ariaAuthoringCases("jsx", "names")),
    tsx: applicable(...ariaAuthoringCases("tsx", "names")), vue: applicable(...ariaAuthoringCases("vue", "names")),
  },
  ariaRoles: {
    html: applicable(...ariaAuthoringCases("html", "roles")), jsx: applicable(...ariaAuthoringCases("jsx", "roles")),
    tsx: applicable(...ariaAuthoringCases("tsx", "roles")), vue: applicable(...ariaAuthoringCases("vue", "roles")),
  },
  ariaAllowedAttr: {
    html: applicable(...ariaWidgetCases("html", true)), jsx: applicable(...ariaWidgetCases("jsx", true)),
    tsx: applicable(...ariaWidgetCases("tsx", true)), vue: applicable(...ariaWidgetCases("vue", true)),
  },
  requireAriaWidgetName: {
    html: applicable(...ariaWidgetCases("html", false)), jsx: applicable(...ariaWidgetCases("jsx", false)),
    tsx: applicable(...ariaWidgetCases("tsx", false)), vue: applicable(...ariaWidgetCases("vue", false)),
  },
  validAutocomplete: {
    html: applicable(...autocompleteCases("html")), jsx: applicable(...autocompleteCases("jsx")),
    tsx: applicable(...autocompleteCases("tsx")), vue: applicable(...autocompleteCases("vue")),
  },
  requireDialogName: {
    html: applicable(...dialogNameCases("html")), jsx: applicable(...dialogNameCases("jsx")),
    tsx: applicable(...dialogNameCases("tsx")), vue: applicable(...dialogNameCases("vue")),
  },
  requireHoverKeyboardAccess: {
    html: notApplicable("The rule follows a local React state update."),
    jsx: applicable(...hoverKeyboardCases("jsx")),
    tsx: applicable(...hoverKeyboardCases("tsx")),
    vue: notApplicable("The rule follows a local React state update."),
  },
  requireActiveDescendantFocus: {
    html: applicable(...activeDescendantFocusCases("html")), jsx: applicable(...activeDescendantFocusCases("jsx")),
    tsx: applicable(...activeDescendantFocusCases("tsx")), vue: applicable(...activeDescendantFocusCases("vue")),
  },
  requireOpenListboxOptions: {
    html: applicable(...openListboxCases("html")), jsx: applicable(...openListboxCases("jsx")),
    tsx: applicable(...openListboxCases("tsx")), vue: applicable(...openListboxCases("vue")),
  },
  allowViewportZoom: {
    html: applicable(...viewportZoomCases("html")), jsx: applicable(...viewportZoomCases("jsx")),
    tsx: applicable(...viewportZoomCases("tsx")), vue: applicable(...viewportZoomCases("vue")),
  },
  requireAriaParent: {
    html: applicable(...ariaParentCases("html")), jsx: applicable(...ariaParentCases("jsx")),
    tsx: applicable(...ariaParentCases("tsx")), vue: applicable(...ariaParentCases("vue")),
  },
  noUnsupportedListboxControls: {
    html: applicable(...listboxControlCases("html")), jsx: applicable(...listboxControlCases("jsx")),
    tsx: applicable(...listboxControlCases("tsx")), vue: applicable(...listboxControlCases("vue")),
  },
  requireKeyboardInteraction: {
    html: applicable(...keyboardCases('html')),
    jsx: applicable(...keyboardCases('jsx')),
    tsx: applicable(...keyboardCases('tsx')),
    vue: applicable(...keyboardCases('vue')),
  },
});
