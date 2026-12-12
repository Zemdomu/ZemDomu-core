import type { NodePath } from "@babel/traverse";
import * as t from "@babel/types";
import {
  htmlSourceAttributes,
  isKnownNativeTag,
  jsxSourceAttributes,
  owns,
  vueBindingExpression,
} from "../element-evidence";
import type { SourceAttributes } from "../element-evidence";
import type { LintResult, Rule } from "../linter";
import type { ElementNode } from "../simpleHtmlParser";
import { embeddedStylesheets } from "../stylesheet-sources";
import { createStylesheetVisibility } from "./stylesheet-visibility";
import type { StyledElement } from "./stylesheet-visibility";

const ruleName = "ariaHiddenFocus";
const formControls = new Set(["button", "input", "select", "textarea"]);
const inactiveContent = new Set([
  "iframe", "noembed", "noframes", "noscript", "plaintext", "script", "select", "style", "template", "textarea", "title", "xmp",
]);
const focusAttributes = [
  "aria-hidden", "contenteditable", "controls", "disabled", "hidden", "href", "inert", "name", "open", "style", "tabindex", "type",
];

interface AncestorEvidence extends StyledElement {
  throughFirstChild: string | undefined;
}

function isPresent(attrs: SourceAttributes, name: string): boolean {
  return owns(attrs, name) && attrs[name] !== false && attrs[name] !== null;
}

function isAriaHidden({ attrs }: StyledElement): boolean {
  return attrs["aria-hidden"] === true || String(attrs["aria-hidden"]).toLowerCase() === "true";
}

function mayBeVisuallyHidden(attrs: SourceAttributes): boolean {
  return owns(attrs, "*") || isPresent(attrs, "hidden") || isPresent(attrs, "inert")
    || (owns(attrs, "style") && attrs.style === undefined)
    || /(?:^|;)\s*(?:display\s*:\s*none|content-visibility\s*:\s*hidden|visibility\s*:\s*(?:hidden|collapse))\b/i.test(String(attrs.style ?? ""));
}

function editingHost(attrs: SourceAttributes): boolean {
  return attrs.contenteditable === true || ["", "true", "plaintext-only"].includes(String(attrs.contenteditable).toLowerCase());
}

function mayHaveTabStop({ tag, attrs }: StyledElement): boolean {
  return formControls.has(tag) || ["a", "summary", "audio", "video", "iframe"].includes(tag)
    || owns(attrs, "tabindex") || owns(attrs, "contenteditable");
}

function mayBeClosed(attrs: SourceAttributes): boolean {
  return attrs.open === undefined || !isPresent(attrs, "open");
}

function inSourceTabOrder({ tag, attrs }: StyledElement, ancestors: AncestorEvidence[]): boolean {
  if (!isKnownNativeTag(tag) || mayBeVisuallyHidden(attrs) || owns(attrs, "is")) return false;
  if (tag === "dialog" && mayBeClosed(attrs)) return false;
  if (ancestors.some(parent => mayBeVisuallyHidden(parent.attrs)
    || (parent.tag === "details" && mayBeClosed(parent.attrs)
      && parent.throughFirstChild !== "summary")
    || (parent.tag === "dialog" && mayBeClosed(parent.attrs)))) return false;

  if (formControls.has(tag) && (isPresent(attrs, "disabled") || ancestors.some(parent =>
    parent.tag === "fieldset" && isPresent(parent.attrs, "disabled") && parent.throughFirstChild !== "legend"))) return false;
  if (tag === "input") {
    if (owns(attrs, "type") && attrs.type === undefined) return false;
    const type = String(attrs.type ?? "").toLowerCase();
    if (type === "hidden" || (type === "radio" && isPresent(attrs, "name") && attrs.name !== "")) return false;
  }
  if (["area", "option", "optgroup", "slot", "template", "script", "style"].includes(tag)) return false;
  if (owns(attrs, "tabindex") && attrs.tabindex !== null && attrs.tabindex !== false) {
    if (typeof attrs.tabindex !== "string" || !/^[+-]?\d+$/.test(attrs.tabindex.trim())) return false;
    const index = Number(attrs.tabindex);
    return index >= 0 && index <= 2147483647;
  }
  if (formControls.has(tag) || tag === "iframe") return true;
  if (tag === "a") return typeof attrs.href === "string";
  if (tag === "summary") return ancestors[0]?.tag === "details" && ancestors[0].throughFirstChild === "summary";
  if ((tag === "audio" || tag === "video") && attrs.controls !== undefined && isPresent(attrs, "controls")) return true;
  return editingHost(attrs) && !ancestors.some(parent =>
    editingHost(parent.attrs) || (owns(parent.attrs, "contenteditable") && parent.attrs.contenteditable === undefined));
}

function diagnostic(
  element: StyledElement,
  ancestors: AncestorEvidence[],
  hiddenByStylesheet: (path: StyledElement[]) => boolean,
  offset?: number
): LintResult[] {
  if (!isAriaHidden(element) && !ancestors.some(isAriaHidden)) return [];
  if (!inSourceTabOrder(element, ancestors)) return [];
  if (hiddenByStylesheet([element, ...ancestors])) return [];
  return [{
    rule: ruleName,
    line: 0,
    column: 0,
    offset,
    message: `<${element.tag}> is in the Tab order but hidden from assistive technology by aria-hidden="true".`,
  }];
}

function jsxEvidence(opening: t.JSXOpeningElement): StyledElement | undefined {
  if (!t.isJSXIdentifier(opening.name) || !isKnownNativeTag(opening.name.name)) return;
  const attrs = jsxSourceAttributes(opening);
  if (owns(attrs, "classname")) {
    attrs.class = owns(attrs, "class") && attrs.class !== attrs.classname ? undefined : attrs.classname;
  }
  const style = opening.attributes.find(attribute => t.isJSXAttribute(attribute)
    && t.isJSXIdentifier(attribute.name, { name: "style" }));
  if (t.isJSXAttribute(style) && t.isJSXExpressionContainer(style.value)
    && t.isObjectExpression(style.value.expression)) {
    const declarations: string[] = [];
    for (const property of style.value.expression.properties) {
      if (!t.isObjectProperty(property) || property.computed) return { tag: opening.name.name, attrs };
      const key = t.isIdentifier(property.key) ? property.key.name : t.isStringLiteral(property.key) ? property.key.value : "";
      if (!["display", "visibility", "contentVisibility"].includes(key)) continue;
      if (!t.isStringLiteral(property.value) && !t.isNullLiteral(property.value)) return { tag: opening.name.name, attrs };
      if (t.isStringLiteral(property.value)) declarations.push(`${key === "contentVisibility" ? "content-visibility" : key}:${property.value.value}`);
    }
    attrs.style = declarations.join(";");
  }
  return { tag: opening.name.name, attrs };
}

function firstJsxChild(element: t.JSXElement): t.JSXElement["children"][number] | undefined {
  return element.children.find(child => !t.isJSXText(child)
    && !(t.isJSXExpressionContainer(child) && t.isJSXEmptyExpression(child.expression)));
}

const noStylesheets: readonly string[] = [];

export default function ariaHiddenFocus(stylesheets = noStylesheets): Rule {
  interface HtmlFrame {
    node: ElementNode;
    element: StyledElement;
    boundary: boolean;
    inactive: boolean;
    ariaHidden: boolean;
    leadingChild: ElementNode | undefined;
  }
  const stack: HtmlFrame[] = [];
  let documentBody: ElementNode | undefined;
  let vueSource: string | undefined;
  let hiddenByStylesheet = createStylesheetVisibility(stylesheets);
  return {
    name: ruleName,
    setHtmlContext({ content, filePath, root }) {
      vueSource = /\.vue$/i.test(filePath ?? "") ? content : undefined;
      const topLevelElements = root?.children.filter(child => child.type === "element");
      const html = topLevelElements?.length === 1 && topLevelElements[0].tagName === "html"
        ? topLevelElements[0] : undefined;
      const bodies = html?.children.filter((child): child is ElementNode => child.type === "element" && child.tagName === "body");
      documentBody = bodies?.length === 1 ? bodies[0] : undefined;
      const embedded = root && vueSource === undefined ? embeddedStylesheets(root) : [];
      if (embedded.length) hiddenByStylesheet = createStylesheetVisibility([...stylesheets, ...embedded]);
    },
    enterHtml(node) {
      if (node.type !== "element") return [];
      const raw = Object.fromEntries(Object.entries(node.attrs).map(([name, value]) => [name.toLowerCase(), value]));
      const attrs = vueSource === undefined ? raw : htmlSourceAttributes(raw);
      if (vueSource !== undefined) {
        if (owns(raw, ":") || owns(raw, "v-bind:") || owns(raw, "v-show")) attrs["*"] = undefined;
        for (const name of focusAttributes) {
          if (!owns(attrs, name) || attrs[name] !== undefined) continue;
          const value = vueBindingExpression(raw, name);
          if (t.isStringLiteral(value) || t.isBooleanLiteral(value)) attrs[name] = value.value;
          if (t.isNumericLiteral(value)) attrs[name] = String(value.value);
          if (t.isNullLiteral(value)) attrs[name] = null;
          if (t.isUnaryExpression(value, { operator: "-" }) && t.isNumericLiteral(value.argument)) {
            attrs[name] = String(-value.argument.value);
          }
        }
      }

      const element = { tag: node.tagName, attrs, documentBody: node === documentBody };
      const boundary = !isKnownNativeTag(node.tagName)
        || (vueSource !== undefined && !vueSource.startsWith(`<${node.tagName}`, node.startIndex));
      const parentFrame = stack[stack.length - 1];
      const inactive = parentFrame?.inactive === true;
      const ariaHidden = !boundary && (isAriaHidden(element) || parentFrame?.ariaHidden === true);
      const ancestors: AncestorEvidence[] = [];
      if (ariaHidden && !inactive && mayHaveTabStop(element)) {
        let child = node;
        for (let i = stack.length - 1; i >= 0; i--) {
          const parent = stack[i];
          if (parent.boundary) break;
          ancestors.push({ ...parent.element, throughFirstChild: parent.leadingChild === child ? child.tagName : undefined });
          child = parent.node;
        }
      }
      stack.push({
        node,
        element,
        boundary,
        ariaHidden,
        leadingChild: node.tagName === "details" || node.tagName === "fieldset"
          ? node.children.find(item => item.type === "element") : undefined,
        inactive: inactive || (inactiveContent.has(node.tagName) && !(vueSource !== undefined && node.tagName === "template")),
      });
      return ariaHidden && !inactive && mayHaveTabStop(element)
        ? diagnostic(element, ancestors, hiddenByStylesheet, node.startIndex) : [];
    },
    exitHtml(node) {
      if (node.type === "element") stack.pop();
      return [];
    },
    enterJsx(path) {
      const opening = path.node.openingElement;
      const element = jsxEvidence(opening);
      if (!element || !mayHaveTabStop(element)) return [];
      const ancestors: AncestorEvidence[] = [];
      let child = path.node;
      for (let current: NodePath | null = path.parentPath; current; current = current.parentPath) {
        if (current.isFunction() || current.isJSXAttribute() || current.isCallExpression()) break;
        if (!current.isJSXElement()) continue;
        const parent = jsxEvidence(current.node.openingElement);
        if (!parent) break;
        if (inactiveContent.has(parent.tag)) return [];
        ancestors.push({
          ...parent,
          throughFirstChild: (parent.tag === "details" || parent.tag === "fieldset") && firstJsxChild(current.node) === child
            && t.isJSXIdentifier(child.openingElement.name) ? child.openingElement.name.name : undefined,
        });
        child = current.node;
      }
      return diagnostic(element, ancestors, hiddenByStylesheet, opening.start ?? undefined);
    },
  };
}
