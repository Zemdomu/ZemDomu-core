import * as t from "@babel/types";
import { owns } from "../element-evidence";
import type { SourceAttributes } from "../element-evidence";
import type { LintResult, Rule } from "../linter";
import type { ElementNode } from "../simpleHtmlParser";
import { htmlWidgetAttributes, isHtmlWidgetTarget, jsxWidgetAttributes } from "./aria-widget-evidence";

const ruleName = "allowViewportZoom";
const inactive = new Set([
  "iframe", "noembed", "noframes", "noscript", "plaintext", "script", "style", "template", "textarea", "title", "xmp",
]);
const numeric = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

function literalVariants(content: string): string[] {
  if (!/[{}]|<%/.test(content)) return [content];
  // Both outputs of one literal template conditional can be checked without
  // resolving the condition or assuming its directives never override a key.
  const conditional = /^([^{}]*)\{%\s*if\s+[^{}%]+%\}([^{}]*)(?:\{%\s*else\s*%\}([^{}]*))?\{%\s*endif\s*%\}([^{}]*)$/.exec(content);
  if (!conditional || content.includes("<%")) return [];
  const [, before, yes, no = "", after] = conditional;
  return [before + yes + after, before + no + after];
}

function restrictsZoom(content: string): boolean {
  // Recognize the viewport settings as whole keys and values. The last
  // directive for a key wins. Negative maximum-scale values are ignored.
  let scalable: string | undefined;
  let maximum: number | undefined;
  const directives = /(?:^|[\t\n\f\r ,;])([a-z-]+)[\t\n\f\r ]*=[\t\n\f\r ]*([^\t\n\f\r ,;=]+)/gi;
  for (const [, key, value] of content.toLowerCase().matchAll(directives)) {
    if (key === "user-scalable") scalable = value;
    if (key === "maximum-scale") {
      const limit = value === "yes" ? 1 : numeric.test(value) ? Number(value) : undefined;
      if (limit === undefined || limit >= 0) maximum = limit;
    }
  }
  const scale = scalable !== undefined && numeric.test(scalable) ? Number(scalable) : undefined;
  return scalable === "no" || (scale !== undefined && Math.abs(scale) < 1)
    || (maximum !== undefined && maximum < 2);
}

function check(attrs: SourceAttributes, offset: number | undefined): LintResult[] {
  if (owns(attrs, "*") || owns(attrs, "is") || typeof attrs.name !== "string"
    || attrs.name.toLowerCase() !== "viewport" || typeof attrs.content !== "string" || attrs.content.includes("&")) return [];
  const variants = literalVariants(attrs.content);
  if (!variants.length || !variants.every(restrictsZoom)) return [];
  return [{
    rule: ruleName,
    line: 0,
    column: 0,
    offset,
    message: "Viewport settings restrict zoom below 200%. Allow user scaling and remove maximum-scale or set it to at least 2.",
  }];
}

export default function allowViewportZoom(): Rule {
  let htmlResults: LintResult[] = [];
  return {
    name: ruleName,
    setHtmlContext({ root, content, filePath }) {
      htmlResults = [];
      if (!root || !/viewport/i.test(content)) return;
      const vue = /\.vue$/i.test(filePath ?? "");
      function visit(node: ElementNode): void {
        if (inactive.has(node.tagName) || owns(node.attrs, "v-pre")) return;
        if (node.tagName === "meta" && isHtmlWidgetTarget(node, vue ? content : undefined)) {
          htmlResults.push(...check(htmlWidgetAttributes(node, vue), node.startIndex));
        }
        for (const child of node.children) if (child.type === "element") visit(child);
      }
      visit(root);
    },
    enterJsx(path) {
      const opening = path.node.openingElement;
      if (!t.isJSXIdentifier(opening.name, { name: "meta" }) || path.findParent(parent => parent.isJSXElement()
        && t.isJSXIdentifier(parent.node.openingElement.name) && inactive.has(parent.node.openingElement.name.name))) return [];
      return check(jsxWidgetAttributes(opening), opening.start ?? undefined);
    },
    end() {
      return htmlResults;
    },
  };
}
