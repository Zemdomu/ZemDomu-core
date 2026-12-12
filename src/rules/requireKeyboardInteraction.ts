import * as t from '@babel/types';
import type { NodePath } from '@babel/traverse';
import type { Rule, LintResult } from '../linter';
import type { Node, ElementNode } from '../simpleHtmlParser';
import { isKnownNativeTag } from '../element-evidence';
import { getTag, getJsxAttribute } from './utils';

const roles = new Set(['button', 'checkbox', 'combobox', 'link', 'listbox', 'menuitem',
  'menuitemcheckbox', 'menuitemradio', 'option', 'radio', 'scrollbar', 'searchbox',
  'slider', 'spinbutton', 'switch', 'tab', 'textbox', 'treeitem']);
const native = new Set(['button', 'input', 'select', 'textarea', 'summary']);
const has = (attrs: Record<string, string>, name: string) => Object.prototype.hasOwnProperty.call(attrs, name);

function nativeInteractive(tag: string, attrs: Record<string, string>): boolean {
  return native.has(tag) || (['a', 'area'].includes(tag) && !!attrs.href?.trim())
    || (['audio', 'video'].includes(tag) && has(attrs, 'controls'))
    || (has(attrs, 'contenteditable') && attrs.contenteditable !== 'false');
}

function finding(role: string | undefined, keyboard: boolean, focusable: boolean): LintResult[] {
  const missing = [
    ...(!role || !roles.has(role) ? ['interactive semantics'] : []),
    ...(!keyboard ? ['a keyboard event handler'] : []),
    ...(!focusable ? ['keyboard focusability'] : []),
  ];
  return missing.length ? [{
    rule: 'requireKeyboardInteraction', line: 0, column: 0,
    message: `Clickable non-interactive element needs ${missing.join(', ')}. Prefer a native button or link; verify equivalent keyboard operation.`,
  }] : [];
}

function htmlHidden(node: ElementNode): boolean {
  return has(node.attrs, 'hidden') || node.attrs['aria-hidden'] === 'true'
    || /(?:display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse))/i.test(node.attrs.style ?? '')
    || [':hidden', 'v-bind:hidden', ':aria-hidden', 'v-bind:aria-hidden', 'v-if', 'v-show', 'v-bind'].some(key => has(node.attrs, key));
}

function jsxValue(opening: t.JSXOpeningElement, name: string): string | undefined {
  const attr = getJsxAttribute(opening, name);
  if (!attr) return undefined;
  if (!attr.value) return 'true';
  if (t.isStringLiteral(attr.value)) return attr.value.value;
  if (t.isJSXExpressionContainer(attr.value)) {
    const value = attr.value.expression;
    if (t.isStringLiteral(value) || t.isNumericLiteral(value) || t.isBooleanLiteral(value)) return String(value.value);
    if (t.isNullLiteral(value)) return 'false';
    if (t.isUnaryExpression(value, { operator: '-' }) && t.isNumericLiteral(value.argument)) return String(-value.argument.value);
    return '?';
  }
  return '?';
}

function jsxHidden(path: NodePath<t.JSXElement>): boolean {
  const hidden = (opening: t.JSXOpeningElement) => {
    const aria = jsxValue(opening, 'aria-hidden');
    const attr = jsxValue(opening, 'hidden');
    if (aria === 'true' || aria === '?' || (attr !== undefined && attr !== 'false')) return true;
    const style = getJsxAttribute(opening, 'style')?.value;
    if (t.isJSXExpressionContainer(style) && t.isObjectExpression(style.expression)) {
      return style.expression.properties.some(property => t.isObjectProperty(property)
        && t.isIdentifier(property.key) && t.isStringLiteral(property.value)
        && ((property.key.name === 'display' && property.value.value === 'none')
          || (property.key.name === 'visibility' && ['hidden', 'collapse'].includes(property.value.value))));
    }
    return false;
  };
  return hidden(path.node.openingElement) || !!path.findParent(parent => parent.isJSXElement() && hidden(parent.node.openingElement));
}

export default function requireKeyboardInteraction(): Rule {
  const hiddenStack: boolean[] = [];
  let source = '';
  let isVue = false;
  return {
    name: 'requireKeyboardInteraction',
    setHtmlContext(context) { source = context.content; isVue = /\.vue$/i.test(context.filePath ?? ''); },
    enterHtml(node: Node): LintResult[] {
      if (node.type !== 'element') return [];
      const hidden = htmlHidden(node) || hiddenStack[hiddenStack.length - 1] === true;
      hiddenStack.push(hidden);
      if (hidden || !isKnownNativeTag(node.tagName) || nativeInteractive(node.tagName, node.attrs)
        || (isVue && ['slot', 'template'].includes(node.tagName))
        || (isVue && /^<\s*[A-Z]/.test(source.slice(node.startIndex)))) return [];
      const names = Object.keys(node.attrs);
      const click = names.some(name => /^(?:onclick$|@click(?:\.|$)|v-on:click(?:\.|$))/i.test(name) && node.attrs[name].trim());
      if (!click || names.some(name => [':role', 'v-bind:role', ':tabindex', 'v-bind:tabindex'].includes(name))) return [];
      const keyboard = names.some(name => /^(?:onkey(?:down|up|press)$|@key(?:down|up|press)(?:\.|$)|v-on:key(?:down|up|press)(?:\.|$))/i.test(name) && node.attrs[name].trim());
      const index = node.attrs.tabindex;
      return finding(node.attrs.role, keyboard, index !== undefined && index.trim() !== '' && Number.isFinite(Number(index)));
    },
    exitHtml(node: Node) { if (node.type === 'element') hiddenStack.pop(); return []; },
    enterJsx(path): LintResult[] {
      const opening = path.node.openingElement;
      const tag = getTag(path);
      if (!isKnownNativeTag(tag) || jsxHidden(path) || opening.attributes.some(attribute => t.isJSXSpreadAttribute(attribute))) return [];
      const click = getJsxAttribute(opening, 'onClick');
      if (!click || !click.value) return [];
      if (t.isJSXExpressionContainer(click.value)
        && (t.isNullLiteral(click.value.expression) || t.isBooleanLiteral(click.value.expression)
          || t.isIdentifier(click.value.expression, { name: 'undefined' }))) return [];
      const attrs: Record<string, string> = {};
      for (const [attribute, htmlName] of [['href', 'href'], ['controls', 'controls'], ['contentEditable', 'contenteditable']]) {
        const value = jsxValue(opening, attribute);
        const source = getJsxAttribute(opening, attribute)?.value;
        if (htmlName === 'href' && t.isJSXExpressionContainer(source)
          && (t.isNullLiteral(source.expression) || t.isBooleanLiteral(source.expression)
            || t.isIdentifier(source.expression, { name: 'undefined' }))) continue;
        if (value !== undefined && !(htmlName === 'controls' && value === 'false')) attrs[htmlName] = value;
      }
      if (nativeInteractive(tag, attrs)) return [];
      const role = jsxValue(opening, 'role');
      const index = jsxValue(opening, 'tabIndex') ?? jsxValue(opening, 'tabindex');
      if (role === '?' || index === '?') return [];
      const keyboard = ['onKeyDown', 'onKeyUp', 'onKeyPress'].some(name => {
        const attr = getJsxAttribute(opening, name);
        if (!attr?.value) return false;
        return !(t.isJSXExpressionContainer(attr.value) && (t.isNullLiteral(attr.value.expression)
          || t.isBooleanLiteral(attr.value.expression) || t.isIdentifier(attr.value.expression, { name: 'undefined' })));
      });
      return finding(role, keyboard, index !== undefined && index.trim() !== '' && Number.isFinite(Number(index)))
        .map(result => ({ ...result, line: (opening.loc?.start.line ?? 1) - 1, column: opening.loc?.start.column ?? 0 }));
    },
  };
}
