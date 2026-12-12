import type { NodePath } from "@babel/traverse";
import { concealed, focusableControl, owns } from "../element-evidence";
import type { SourceAttributes } from "../element-evidence";
import type { LintResult, Rule } from "../linter";
import type { ElementNode } from "../simpleHtmlParser";
import { embeddedStylesheets } from "../stylesheet-sources";
import { htmlWidgetAttributes, isHtmlWidgetTarget, jsxWidgetAttributes, jsxWidgetTag } from "./aria-widget-evidence";
import { createStylesheetVisibility } from "./stylesheet-visibility";
import type { StyledElement } from "./stylesheet-visibility";

const ruleName = "requireActiveDescendantFocus";
const activeDescendant = "aria-activedescendant";
const focusAttributes = ["type", "href", "disabled", "tabindex", "contenteditable", "controls", "aria-disabled"];
const inactiveContainers = new Set(["noscript", "script", "select", "slot", "style", "svg", "textarea"]);

function isPresent(attrs: SourceAttributes, name: string): boolean {
  return owns(attrs, name) && attrs[name] !== null && attrs[name] !== false;
}

function needsFocusableHost({ tag, attrs }: StyledElement): boolean {
  if (!owns(attrs, activeDescendant) || attrs[activeDescendant] === null
    || (typeof attrs[activeDescendant] === "string" && !attrs[activeDescendant].trim())) return false;
  if (owns(attrs, "is") || owns(attrs, "ref") || focusAttributes.some(name => owns(attrs, name)
    && (attrs[name] === undefined || /\{\{|<%/.test(String(attrs[name]))))) return false;
  if (isPresent(attrs, "disabled") || String(attrs["aria-disabled"]).toLowerCase() === "true"
    || (tag === "input" && String(attrs.type).toLowerCase() === "hidden")) return false;
  // Browser focus can be set on an element with a negative tabindex.
  if (typeof attrs.tabindex === "string" && /^[\t\n\f\r ]*[+-]?\d/.test(attrs.tabindex)) return false;
  if ((tag === "a" || tag === "area") && typeof attrs.href === "string") return false;
  if (["dialog", "summary", "object", "embed"].includes(tag)) return false;
  return !focusableControl(tag, attrs);
}

function mayBeInactive({ tag, attrs }: StyledElement, isVue: boolean): boolean {
  return concealed(attrs) || String(attrs["aria-hidden"]).toLowerCase() === "true"
    || String(attrs["aria-disabled"]).toLowerCase() === "true"
    || /(?:^|;)\s*content-visibility\s*:\s*hidden\b/i.test(String(attrs.style ?? ""))
    || owns(attrs, "v-show") || isPresent(attrs, "popover") || inactiveContainers.has(tag)
    || (!isVue && tag === "template")
    || ((tag === "dialog" || tag === "details") && (attrs.open === undefined || !isPresent(attrs, "open")))
    || (tag === "fieldset" && isPresent(attrs, "disabled"));
}

export default function requireActiveDescendantFocus(stylesheets: readonly string[] = []): Rule {
  let vueSource: string | undefined;
  let applicableStylesheets = stylesheets;
  let hiddenByCss: ReturnType<typeof createStylesheetVisibility> | undefined;
  const htmlAncestors: ElementNode[] = [];

  function report(path: StyledElement[], offset?: number): LintResult[] {
    if (path.some(element => mayBeInactive(element, vueSource !== undefined))) return [];
    hiddenByCss ??= createStylesheetVisibility(applicableStylesheets);
    if (hiddenByCss(path)) return [];
    return [{
      rule: ruleName, line: 0, column: 0, offset,
      message: `<${path[0].tag}> uses aria-activedescendant but cannot receive focus. Use a focusable element or give it an appropriate tabindex.`,
    }];
  }

  function htmlElement(node: ElementNode): StyledElement {
    return { tag: node.tagName, attrs: htmlWidgetAttributes(node, vueSource !== undefined) };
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
      if (!Object.keys(node.attrs).some(name => /^(?::|v-bind:)?aria-activedescendant(?:\.|$)/i.test(name))
        || !isHtmlWidgetTarget(node, vueSource)) return [];
      const element = htmlElement(node);
      if (!needsFocusableHost(element)) return [];
      const ancestors = htmlAncestors.slice(0, -1).reverse();
      if (vueSource && ancestors.some(ancestor => owns(ancestor.attrs, "v-pre")
        || (ancestor.tagName !== "root" && ancestor.tagName !== "template" && !isHtmlWidgetTarget(ancestor, vueSource)))) return [];
      if (owns(element.attrs, "v-pre")) return [];
      return report([element, ...ancestors.map(htmlElement)], node.startIndex);
    },
    exitHtml(node) {
      if (node.type === "element") htmlAncestors.pop();
      return [];
    },
    enterJsx(path) {
      const opening = path.node.openingElement;
      const tag = jsxWidgetTag(opening);
      if (!tag || !opening.attributes.some(attribute => attribute.type === "JSXAttribute"
        && attribute.name.type === "JSXIdentifier" && attribute.name.name.toLowerCase() === activeDescendant)) return [];
      const attrs = jsxWidgetAttributes(opening);
      if (!needsFocusableHost({ tag, attrs })) return [];
      if (owns(attrs, "classname")) attrs.class = attrs.classname;
      const elements = [{ tag, attrs }];
      for (let parent: NodePath | null = path.parentPath; parent; parent = parent.parentPath) {
        if (parent.isFunction() || parent.isJSXAttribute() || parent.isCallExpression()) break;
        if (!parent.isJSXElement()) continue;
        const opening = parent.node.openingElement;
        const tag = jsxWidgetTag(opening);
        if (!tag) return [];
        const attrs = jsxWidgetAttributes(opening);
        if (owns(attrs, "classname")) attrs.class = attrs.classname;
        elements.push({ tag, attrs });
      }
      return report(elements, opening.start ?? undefined);
    },
  };
}
