import * as t from "@babel/types";
import { htmlSourceAttributes, isKnownNativeTag, jsxSourceAttributes, owns, vueBindingExpression } from "../element-evidence";
import type { SourceAttributes } from "../element-evidence";
import type { ElementNode } from "../simpleHtmlParser";
import { firstConcreteAriaRole } from "./aria-role-tokens";

const nonWidgets = new Set(["script", "slot", "style", "template", "title"]);

function fromLiteral(value: t.Node | null | undefined): string | boolean | null | undefined {
  if (t.isStringLiteral(value) || t.isBooleanLiteral(value)) return value.value;
  if (t.isNumericLiteral(value)) return String(value.value);
  if (t.isNullLiteral(value)) return null;
  if (t.isTemplateLiteral(value) && value.expressions.length === 0) return value.quasis[0].value.cooked ?? undefined;
}

export function isHtmlWidgetTarget(node: ElementNode, vueSource: string | undefined): boolean {
  return isKnownNativeTag(node.tagName) && !nonWidgets.has(node.tagName)
    && (vueSource === undefined || matchesHtmlOpeningTag(node, vueSource, true));
}

export function matchesHtmlOpeningTag(node: ElementNode, source: string, caseSensitive = false): boolean {
  const end = node.startIndex + node.tagName.length + 1;
  const opening = source.slice(node.startIndex, end);
  return (caseSensitive ? opening : opening.toLowerCase()) === `<${node.tagName}`
    && /^[\t\n\f\r />]$/.test(source.charAt(end));
}

export function hasHtmlRole(node: ElementNode): boolean {
  return Object.keys(node.attrs).some(attr => /^(?::|v-bind:)?role(?:\.|$)/i.test(attr));
}

export function htmlWidgetAttributes(node: ElementNode, isVue: boolean): SourceAttributes {
  const raw = Object.fromEntries(Object.entries(node.attrs).map(([name, value]) => [name.toLowerCase(), value]));
  if (!isVue) return raw;
  const attrs = htmlSourceAttributes(raw);
  if (owns(raw, ":") || owns(raw, "v-bind:")) attrs["*"] = undefined;
  for (const attr of Object.keys(attrs)) {
    if (attrs[attr] === undefined && attr !== "*") attrs[attr] = fromLiteral(vueBindingExpression(raw, attr));
  }
  return attrs;
}

export function jsxWidgetTag(opening: t.JSXOpeningElement): string | undefined {
  if (t.isJSXIdentifier(opening.name) && isKnownNativeTag(opening.name.name) && !nonWidgets.has(opening.name.name)) {
    return opening.name.name;
  }
}

export function hasJsxRole(opening: t.JSXOpeningElement): boolean {
  return opening.attributes.some(attr => t.isJSXAttribute(attr) && t.isJSXIdentifier(attr.name)
    && attr.name.name.toLowerCase() === "role");
}

export function jsxWidgetAttributes(opening: t.JSXOpeningElement): SourceAttributes {
  const attrs = jsxSourceAttributes(opening);
  for (const attr of opening.attributes) {
    if (!t.isJSXAttribute(attr) || !t.isJSXIdentifier(attr.name)) continue;
    const value = t.isJSXExpressionContainer(attr.value) ? attr.value.expression : attr.value;
    if (t.isTemplateLiteral(value)) attrs[attr.name.name.toLowerCase()] = fromLiteral(value);
  }
  return attrs;
}

export function explicitWidgetRole(attrs: SourceAttributes): string | undefined {
  if (owns(attrs, "*") || owns(attrs, "is") || typeof attrs.role !== "string" || /[&{}]|<%/.test(attrs.role)) return;
  return firstConcreteAriaRole(attrs.role);
}
