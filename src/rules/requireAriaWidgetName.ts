import type { NodePath } from "@babel/traverse";
import * as t from "@babel/types";
import { concealed, isKnownNativeTag, owns } from "../element-evidence";
import type { SourceAttributes } from "../element-evidence";
import type { LintResult, Rule } from "../linter";
import type { ElementNode, Node } from "../simpleHtmlParser";
import { embeddedStylesheets } from "../stylesheet-sources";
import { explicitWidgetRole, hasHtmlRole, hasJsxRole, htmlWidgetAttributes, isHtmlWidgetTarget, jsxWidgetAttributes, jsxWidgetTag } from "./aria-widget-evidence";
import { hasHtmlAccessibleText, isHtmlHidden, jsxElementTextState } from "./requireButtonText";
import { createStylesheetVisibility } from "./stylesheet-visibility";
import type { StyledElement } from "./stylesheet-visibility";

const ruleName = "requireAriaWidgetName";
const widgetRoles = new Set(["checkbox", "menuitemcheckbox", "menuitemradio", "option", "radio", "switch", "tab"]);
const nameAttributes = ["aria-label", "aria-labelledby", "title"];
const nativeControls = new Set(["button", "input", "meter", "option", "output", "progress", "select", "textarea"]);
const opaqueChildren = new Set(["slot", "use"]);
const inertContainers = new Set(["iframe", "noscript", "script", "style", "textarea", "title"]);

function couldHaveNameAttribute(attrs: SourceAttributes): boolean {
  return owns(attrs, "*") || nameAttributes.some(name => owns(attrs, name)
    && (attrs[name] === undefined || (attrs[name] != null && String(attrs[name]).trim() !== "")));
}

function isHiddenContainer({ tag, attrs }: StyledElement): boolean {
  const mayBeClosed = (tag === "dialog" || tag === "details") && (attrs.open == null || attrs.open === false);
  return inertContainers.has(tag) || concealed(attrs) || mayBeClosed || owns(attrs, "v-show");
}

function targetRole(tag: string, attrs: SourceAttributes): string | undefined {
  if (nativeControls.has(tag) || (tag === "a" && owns(attrs, "href"))) return;
  const role = explicitWidgetRole(attrs);
  return role && widgetRoles.has(role) ? role : undefined;
}

function htmlChildCouldName(node: Node, isVue: boolean): boolean {
  if (node.type !== "element" || isHtmlHidden(node)) return false;
  if (opaqueChildren.has(node.tagName) || nativeControls.has(node.tagName) || !isKnownNativeTag(node.tagName)) return true;
  const attrs = htmlWidgetAttributes(node, isVue);
  return couldHaveNameAttribute(attrs) || owns(attrs, "v-text") || owns(attrs, "v-html")
    || owns(attrs, "inner-html") || owns(attrs, "text-content") || node.children.some(child => htmlChildCouldName(child, isVue));
}

function jsxChildCouldName(child: t.JSXElement["children"][number]): boolean {
  if (t.isJSXFragment(child)) return child.children.some(jsxChildCouldName);
  if (t.isJSXExpressionContainer(child)) {
    if (t.isJSXElement(child.expression) || t.isJSXFragment(child.expression)) return jsxChildCouldName(child.expression);
    return !t.isJSXEmptyExpression(child.expression) && !t.isNullLiteral(child.expression)
      && !t.isBooleanLiteral(child.expression) && !t.isStringLiteral(child.expression)
      && !t.isIdentifier(child.expression, { name: "undefined" });
  }
  if (!t.isJSXElement(child)) return false;
  const { openingElement: opening } = child;
  const tag = jsxWidgetTag(opening);
  if (!tag || opaqueChildren.has(tag) || nativeControls.has(tag)) return true;
  const attrs = jsxWidgetAttributes(opening);
  if (attrs["aria-hidden"] === true || attrs["aria-hidden"] === "true") return false;
  return couldHaveNameAttribute(attrs) || owns(attrs, "children") || owns(attrs, "dangerouslysetinnerhtml")
    || child.children.some(jsxChildCouldName);
}

function report(role: string, offset: number | undefined): LintResult[] {
  return [{ rule: ruleName, line: 0, column: 0, offset,
    message: `Control with role="${role}" is missing an accessible name. Provide text or an ARIA label.` }];
}

export default function requireAriaWidgetName(stylesheets: readonly string[] = []): Rule {
  let vueSource: string | undefined;
  let hiddenByCss = createStylesheetVisibility(stylesheets);
  const htmlAncestors: ElementNode[] = [];

  function isExposed(element: StyledElement, ancestors: StyledElement[]): boolean {
    const path = [element, ...ancestors];
    return !path.some(isHiddenContainer) && !hiddenByCss(path);
  }

  return {
    name: ruleName,
    setHtmlContext({ content, filePath, root }) {
      vueSource = /\.vue$/i.test(filePath ?? "") ? content : undefined;
      const embedded = root && vueSource === undefined ? embeddedStylesheets(root) : [];
      if (embedded.length) hiddenByCss = createStylesheetVisibility([...stylesheets, ...embedded]);
    },
    enterHtml(node) {
      if (node.type !== "element") return [];
      htmlAncestors.push(node);
      if (!hasHtmlRole(node) || !isHtmlWidgetTarget(node, vueSource)) return [];
      const isVue = vueSource !== undefined;
      const attrs = htmlWidgetAttributes(node, isVue);
      const role = targetRole(node.tagName, attrs);
      if (!role || couldHaveNameAttribute(attrs) || owns(attrs, "v-text") || owns(attrs, "v-html")
        || owns(attrs, "inner-html") || owns(attrs, "text-content")) return [];
      if (hasHtmlAccessibleText(node, false) || node.children.some(child => htmlChildCouldName(child, isVue))) return [];
      const ancestors = htmlAncestors.slice(0, -1).reverse()
        .map(parent => ({ tag: parent.tagName, attrs: htmlWidgetAttributes(parent, isVue) }));
      if (!isExposed({ tag: node.tagName, attrs }, ancestors)) return [];
      return report(role, node.startIndex);
    },
    exitHtml(node) {
      if (node.type === "element") htmlAncestors.pop();
      return [];
    },
    enterJsx(path) {
      const { openingElement: opening } = path.node;
      if (!hasJsxRole(opening)) return [];
      const tag = jsxWidgetTag(opening);
      if (!tag) return [];
      const attrs = jsxWidgetAttributes(opening);
      const role = targetRole(tag, attrs);
      if (!role || couldHaveNameAttribute(attrs) || owns(attrs, "children") || owns(attrs, "dangerouslysetinnerhtml")) return [];
      if (jsxElementTextState(path.node, false) !== "empty" || path.node.children.some(jsxChildCouldName)) return [];
      const ancestors: StyledElement[] = [];
      for (let parent: NodePath | null = path.parentPath; parent; parent = parent.parentPath) {
        if (parent.isFunction() || parent.isJSXAttribute() || parent.isCallExpression()) break;
        if (!parent.isJSXElement()) continue;
        const opening = parent.node.openingElement;
        const tag = jsxWidgetTag(opening);
        if (!tag) break;
        ancestors.push({ tag, attrs: jsxWidgetAttributes(opening) });
      }
      if (!isExposed({ tag, attrs }, ancestors)) return [];
      return report(role, opening.start ?? undefined);
    },
  };
}
