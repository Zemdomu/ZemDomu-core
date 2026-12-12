import { parseExpression } from '@babel/parser';
import * as t from '@babel/types';
import type { NodePath } from '@babel/traverse';

/** Undefined is deliberately retained as unknown, rather than absent. */
export type SourceAttributes = Record<string, string | boolean | null | undefined>;
export interface ElementLocation { tagName: string; line: number; column: number }

const nativeTags = new Set(('a abbr address area article aside audio b base bdi bdo blockquote body br button canvas caption cite code col colgroup data datalist dd del details dfn dialog div dl dt em embed fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 head header hgroup hr html i iframe img input ins kbd label legend li link main map mark menu meta meter nav noscript object ol optgroup option output p picture pre progress q rp rt ruby s samp script search section select slot small source span strong style sub summary sup table tbody td template textarea tfoot th thead time title tr track u ul var video wbr svg path g rect circle text').split(' '));

export function isKnownNativeTag(tag: string): boolean {
  return nativeTags.has(tag);
}

export function vueBindingExpression(attrs: Record<string, string>, name: string): t.Expression | undefined {
  const value = attrs[`:${name}`] ?? attrs[`v-bind:${name}`];
  if (value === undefined) return;
  try {
    return parseExpression(value);
  } catch {
    return undefined;
  }
}

export function jsxSourceAttributes(opening: t.JSXOpeningElement): SourceAttributes {
  const attrs: SourceAttributes = {};
  for (const attr of opening.attributes) {
    if (t.isJSXSpreadAttribute(attr)) { attrs['*'] = undefined; continue; }
    if (!t.isJSXIdentifier(attr.name)) continue;
    const name = attr.name.name.toLowerCase();
    const value = t.isJSXExpressionContainer(attr.value) ? attr.value.expression : attr.value;
    attrs[name] = !attr.value ? true : t.isBooleanLiteral(value) ? value.value : t.isStringLiteral(value)
      || t.isNumericLiteral(value) ? String(value.value) : t.isNullLiteral(value) ? null
      : t.isUnaryExpression(value, { operator: '-' }) && t.isNumericLiteral(value.argument)
        ? String(-value.argument.value) : undefined;
  }
  return attrs;
}

export function htmlSourceAttributes(attrs: Record<string, string>): SourceAttributes {
  const result: SourceAttributes = { ...attrs };
  for (const name of Object.keys(attrs)) {
    if (name === 'v-bind' || name.startsWith('v-bind:[') || name.startsWith(':[')) result['*'] = undefined;
    else if (name.startsWith(':') || name.startsWith('v-bind:')) result[name.replace(/^(?:v-bind:|:)/, '').split('.')[0]] = undefined;
  }
  return result;
}

/** Only syntax-proven DOM ancestry: never cross a callback, prop, or custom component. */
export function jsxNativeAncestors(path: NodePath<t.JSXElement>): ElementLocation[] {
  const result: ElementLocation[] = [];
  let parent: NodePath | null = path.parentPath;
  while (parent) {
    if (parent.isFunction() || parent.isJSXAttribute() || parent.isCallExpression()) break;
    if (parent.isJSXElement()) {
      const name = parent.node.openingElement.name;
      if (!t.isJSXIdentifier(name) || !/^[a-z][a-z0-9]*$/.test(name.name)) break;
      const loc = parent.node.openingElement.loc?.start;
      result.unshift({ tagName: name.name, line: (loc?.line ?? 1) - 1, column: loc?.column ?? 0 });
    }
    parent = parent.parentPath;
  }
  return result;
}

export const owns = (attrs: SourceAttributes, name: string) => Object.prototype.hasOwnProperty.call(attrs, name);
const unknown = (attrs: SourceAttributes, names: string[]) => owns(attrs, '*') || names.some(name => owns(attrs, name) && attrs[name] === undefined);

export function concealed(attrs: SourceAttributes): boolean {
  return unknown(attrs, ['hidden', 'inert', 'aria-hidden', 'style'])
    || (owns(attrs, 'hidden') && attrs.hidden !== null && attrs.hidden !== false)
    || (owns(attrs, 'inert') && attrs.inert !== null && attrs.inert !== false)
    || attrs['aria-hidden'] === 'true' || attrs['aria-hidden'] === true
    || /(?:display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse))/i.test(String(attrs.style ?? ''));
}

export function interactiveContainer(tag: string, attrs: SourceAttributes): boolean {
  if (unknown(attrs, ['role', 'href', 'disabled']) || concealed(attrs) || (owns(attrs, 'disabled') && attrs.disabled !== false && attrs.disabled !== null)) return false;
  return tag === 'button' || (tag === 'a' && typeof attrs.href === 'string' && !!attrs.href.trim())
    || ['button', 'link'].includes(String(attrs.role));
}

export function focusableControl(tag: string, attrs: SourceAttributes): boolean {
  if (unknown(attrs, ['type', 'href', 'disabled', 'tabindex', 'contenteditable', 'controls']) || concealed(attrs)
    || (owns(attrs, 'disabled') && attrs.disabled !== false && attrs.disabled !== null)) return false;
  if (tag === 'input' && String(attrs.type ?? '').toLowerCase() === 'hidden') return false;
  if (['button', 'input', 'select', 'textarea', 'iframe'].includes(tag)) return true;
  if (['a', 'area'].includes(tag) && typeof attrs.href === 'string' && !!attrs.href.trim()) return true;
  if (['audio', 'video'].includes(tag) && owns(attrs, 'controls') && attrs.controls !== false && attrs.controls !== null) return true;
  if (attrs.contenteditable === true || ['', 'true', 'plaintext-only'].includes(String(attrs.contenteditable).toLowerCase())) return true;
  return typeof attrs.tabindex === 'string' && /^-?\d+$/.test(attrs.tabindex.trim());
}
