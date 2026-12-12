import type { NodePath } from "@babel/traverse";
import type { JSXElement } from "@babel/types";
import { concealed, owns } from "../element-evidence";
import type { SourceAttributes } from "../element-evidence";
import type { LintResult, Rule } from "../linter";
import type { ElementNode } from "../simpleHtmlParser";
import { embeddedStylesheets } from "../stylesheet-sources";
import { explicitWidgetRole, hasHtmlRole, hasJsxRole, htmlWidgetAttributes, isHtmlWidgetTarget, jsxWidgetAttributes, jsxWidgetTag } from "./aria-widget-evidence";
import { createStylesheetVisibility } from "./stylesheet-visibility";
import type { StyledElement } from "./stylesheet-visibility";

const ruleName = "requireDialogName";
const nameAttributes = ["aria-label", "aria-labelledby", "title"];
const inactiveContainers = new Set(["iframe", "noscript", "script", "select", "slot", "style", "template", "textarea", "title"]);

function isOpen(attrs: SourceAttributes, jsx: boolean): boolean {
  const { open } = attrs;
  return open === true || (typeof open === "string" && (!jsx || open !== "") && !/\{\{|<%/.test(open));
}

function mayBeHidden({ tag, attrs }: StyledElement, jsx: boolean): boolean {
  return inactiveContainers.has(tag) || concealed(attrs)
    || String(attrs["aria-hidden"]).toLowerCase() === "true"
    || /(?:^|;)\s*content-visibility\s*:\s*hidden\b/i.test(String(attrs.style ?? ""))
    || (owns(attrs, "popover") && attrs.popover !== null)
    || (owns(attrs, "v-show") && attrs["v-show"]?.toString().trim() !== "true")
    || ((tag === "dialog" || tag === "details") && !isOpen(attrs, jsx));
}

function unnamedDialog({ tag, attrs }: StyledElement): string | undefined {
  if (owns(attrs, "*") || owns(attrs, "is")) return;
  const role = owns(attrs, "role") ? explicitWidgetRole(attrs) : tag === "dialog" ? "dialog" : undefined;
  if (role !== "dialog" && role !== "alertdialog") return;
  if (nameAttributes.some(name => {
    if (!owns(attrs, name)) return false;
    const value = attrs[name];
    return value === undefined || (value !== null && String(value).replace(/&(?:nbsp|#160|#32);/gi, " ").trim() !== "");
  })) return;
  return role;
}

function report(role: string, offset?: number): LintResult[] {
  return [{
    rule: ruleName,
    line: 0,
    column: 0,
    offset,
    message: `Open ${role} is missing an accessible name. Provide aria-label or reference its title with aria-labelledby.`,
  }];
}

function jsxStyledElement({ node }: NodePath<JSXElement>): StyledElement | undefined {
  const { openingElement } = node;
  const tag = jsxWidgetTag(openingElement);
  if (!tag) return;
  const attrs = jsxWidgetAttributes(openingElement);
  if (owns(attrs, "classname")) attrs.class = attrs.classname;
  return { tag, attrs };
}

export default function requireDialogName(stylesheets: readonly string[] = []): Rule {
  let vueSource: string | undefined;
  let applicableStylesheets = stylesheets;
  let hiddenByCss: ReturnType<typeof createStylesheetVisibility> | undefined;
  const htmlAncestors: ElementNode[] = [];

  function htmlStyledElement(node: ElementNode): StyledElement {
    return { tag: node.tagName, attrs: htmlWidgetAttributes(node, vueSource !== undefined) };
  }

  function isExposed(path: StyledElement[], jsx: boolean): boolean {
    if (path.some(element => mayBeHidden(element, jsx))) return false;
    hiddenByCss ??= createStylesheetVisibility(applicableStylesheets);
    return !hiddenByCss(path);
  }

  return {
    name: ruleName,
    setHtmlContext({ content, filePath, root }) {
      vueSource = /\.vue$/i.test(filePath ?? "") ? content : undefined;
      const embedded = root && vueSource === undefined ? embeddedStylesheets(root) : [];
      if (embedded.length) applicableStylesheets = [...stylesheets, ...embedded];
    },
    enterHtml(node) {
      if (node.type !== "element") return [];
      htmlAncestors.push(node);
      if ((node.tagName !== "dialog" && !hasHtmlRole(node)) || !isHtmlWidgetTarget(node, vueSource)) return [];
      const element = htmlStyledElement(node);
      const role = unnamedDialog(element);
      if (!role) return [];
      const ancestors = htmlAncestors.slice(0, -1).reverse().map(htmlStyledElement);
      return isExposed([element, ...ancestors], false) ? report(role, node.startIndex) : [];
    },
    exitHtml(node) {
      if (node.type === "element") htmlAncestors.pop();
      return [];
    },
    enterJsx(path) {
      const element = jsxStyledElement(path);
      if (!element || (element.tag !== "dialog" && !hasJsxRole(path.node.openingElement))) return [];
      const role = unnamedDialog(element);
      if (!role) return [];
      const ancestors = [element];
      for (let parent: NodePath | null = path.parentPath; parent; parent = parent.parentPath) {
        if (parent.isFunction() || parent.isJSXAttribute() || parent.isCallExpression()) break;
        if (!parent.isJSXElement()) continue;
        const ancestor = jsxStyledElement(parent);
        if (!ancestor) break;
        ancestors.push(ancestor);
      }
      return isExposed(ancestors, true) ? report(role, path.node.openingElement.start ?? undefined) : [];
    },
  };
}
