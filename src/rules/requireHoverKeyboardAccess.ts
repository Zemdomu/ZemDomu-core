import type { Binding, NodePath, Scope } from "@babel/traverse";
import * as t from "@babel/types";
import { concealed, owns } from "../element-evidence";
import type { LintResult, Rule } from "../linter";
import { jsxWidgetAttributes, jsxWidgetTag } from "./aria-widget-evidence";
import { jsxElementTextState } from "./requireButtonText";
import { createHoverReveal } from "./stylesheet-visibility";
import type { StyledElement } from "./stylesheet-visibility";
import { getJsxAttribute } from "./utils";

const ruleName = "requireHoverKeyboardAccess";
const hoverEvents = new Set(["onMouseEnter", "onMouseOver", "onPointerEnter", "onPointerOver"]);
const alternativeEvents = /^(?:onFocus|onBlur|onKeyDown|onKeyUp|onKeyPress|onClick)(?:Capture)?$/;
const interactiveContent = new Set(["button", "input", "select", "textarea"]);

function isReactState(scope: Scope, callee: t.Node): boolean {
  if (t.isIdentifier(callee)) {
    const binding = scope.getBinding(callee.name)?.path;
    return !!binding?.isImportSpecifier() && t.isIdentifier(binding.node.imported, { name: "useState" })
      && binding.parentPath.isImportDeclaration() && binding.parentPath.node.source.value === "react";
  }
  if (!t.isMemberExpression(callee) || callee.computed || !t.isIdentifier(callee.property, { name: "useState" })
    || !t.isIdentifier(callee.object)) return false;
  const binding = scope.getBinding(callee.object.name)?.path;
  return !!binding && (binding.isImportDefaultSpecifier() || binding.isImportNamespaceSpecifier())
    && binding.parentPath.isImportDeclaration() && binding.parentPath.node.source.value === "react";
}

function stateShownOnlyByHover(attribute: NodePath<t.JSXAttribute>): Binding | undefined {
  const value = attribute.get("value");
  if (!value.isJSXExpressionContainer()) return;
  const handler = value.get("expression");
  if (!handler.isArrowFunctionExpression() && !handler.isFunctionExpression()) return;
  const body = handler.node.body;
  const statement = t.isBlockStatement(body) && body.body.length === 1 ? body.body[0] : undefined;
  const call = t.isExpressionStatement(statement) ? statement.expression : t.isReturnStatement(statement) ? statement.argument : body;
  if (!t.isCallExpression(call) || !t.isIdentifier(call.callee) || call.arguments.length !== 1
    || !t.isBooleanLiteral(call.arguments[0], { value: true })) return;

  const setter = handler.scope.getBinding(call.callee.name);
  if (!setter?.constant || !setter.path.isVariableDeclarator()) return;
  const { id, init } = setter.path.node;
  if (!t.isArrayPattern(id) || !t.isIdentifier(id.elements[0]) || !t.isIdentifier(id.elements[1], { name: call.callee.name })
    || !t.isCallExpression(init) || !isReactState(setter.path.scope, init.callee)
    || !t.isBooleanLiteral(init.arguments[0], { value: false })) return;
  // A second way of opening this state, or an escaped updater, can provide keyboard access.
  if (setter.referencePaths.some(ref => {
    if (ref.node === call.callee) return false;
    const parent = ref.parentPath;
    return !parent?.isCallExpression() || parent.node.callee !== ref.node
      || parent.node.arguments.length !== 1 || !t.isBooleanLiteral(parent.node.arguments[0], { value: false });
  })) return;
  const state = setter.path.scope.getBinding(id.elements[0].name);
  return state?.constant ? state : undefined;
}

function isState(node: t.Node | null | undefined, scope: Scope, state: Binding): boolean {
  return t.isIdentifier(node) && scope.getBinding(node.name) === state;
}

function hasContents(node: t.Node, revealsHidden = false): boolean {
  if (t.isJSXElement(node)) {
    const attrs = jsxWidgetAttributes(node.openingElement);
    if (revealsHidden) attrs.hidden = false;
    if (concealed(attrs)) return false;
    if (jsxElementTextState(node, false) !== "empty") return true;
    const tag = jsxWidgetTag(node.openingElement);
    return (tag !== undefined && interactiveContent.has(tag)) || node.children.some(child => hasContents(child));
  }
  if (t.isJSXFragment(node)) return node.children.some(child => hasContents(child));
  if (t.isJSXText(node) || t.isStringLiteral(node)) return node.value.trim() !== "";
  if (t.isNumericLiteral(node)) return true;
  return t.isJSXExpressionContainer(node) && !t.isJSXEmptyExpression(node.expression) && hasContents(node.expression);
}

function noContent(node: t.Expression): boolean {
  return t.isNullLiteral(node) || t.isBooleanLiteral(node, { value: false }) || t.isIdentifier(node, { name: "undefined" });
}

function classValue(node: t.Node, scope: Scope, state: Binding, visible: boolean): string | undefined {
  if (t.isStringLiteral(node)) return node.value;
  if (t.isConditionalExpression(node) && isState(node.test, scope, state)) {
    const branch = visible ? node.consequent : node.alternate;
    return t.isStringLiteral(branch) ? branch.value : undefined;
  }
  if (t.isTemplateLiteral(node)) {
    let value = node.quasis[0].value.cooked ?? "";
    for (const [index, expression] of node.expressions.entries()) {
      const part = classValue(expression, scope, state, visible);
      if (part === undefined) return;
      value += part + (node.quasis[index + 1].value.cooked ?? "");
    }
    return value;
  }
}

function jsxEvidence({ openingElement }: t.JSXElement): StyledElement | undefined {
  const tag = jsxWidgetTag(openingElement);
  if (!tag) return;
  const attrs = jsxWidgetAttributes(openingElement);
  if (owns(attrs, "classname")) attrs.class = attrs.classname;
  return { tag, attrs };
}

function jsxAttributeExpression(node: t.JSXElement, name: string): t.Expression | undefined {
  const value = getJsxAttribute(node.openingElement, name)?.value;
  return t.isJSXExpressionContainer(value) && !t.isJSXEmptyExpression(value.expression) ? value.expression : undefined;
}

function hasAlternativeHandler(path: NodePath<t.JSXElement>): boolean {
  return path.node.openingElement.attributes.some(attribute => t.isJSXSpreadAttribute(attribute)
    || (t.isJSXAttribute(attribute) && t.isJSXIdentifier(attribute.name)
      && alternativeEvents.test(attribute.name.name)));
}

function exposedAncestors(path: NodePath, checkHandlers: boolean): StyledElement[] | undefined {
  const ancestors: StyledElement[] = [];
  for (let parent = path.parentPath; parent; parent = parent.parentPath) {
    if (parent.isFunction() || parent.isJSXAttribute() || parent.isCallExpression()) break;
    if (!parent.isJSXElement()) continue;
    if (checkHandlers && hasAlternativeHandler(parent)) return;
    const ancestor = jsxEvidence(parent.node);
    if (!ancestor || concealed(ancestor.attrs)) return;
    ancestors.push(ancestor);
  }
  return ancestors;
}

export default function requireHoverKeyboardAccess(stylesheets: readonly string[] = []): Rule {
  let reveals: ReturnType<typeof createHoverReveal> | undefined;

  function stateRevealsContent(trigger: NodePath<t.JSXElement>, state: Binding): boolean {
    let found = false;
    trigger.traverse({
      Function(path) { path.skip(); },
      JSXExpressionContainer(path) {
        if (found || (!path.parentPath.isJSXElement() && !path.parentPath.isJSXFragment())) return;
        const { expression } = path.node;
        const content = t.isLogicalExpression(expression, { operator: "&&" }) && isState(expression.left, path.scope, state)
          ? expression.right
          : t.isConditionalExpression(expression) && isState(expression.test, path.scope, state) && noContent(expression.alternate)
            ? expression.consequent : undefined;
        if (content && hasContents(content) && exposedAncestors(path, true)) found = true;
      },
      JSXElement(path) {
        if (found) return;
        const element = jsxEvidence(path.node);
        if (!element || owns(element.attrs, "*")) return;
        const hidden = jsxAttributeExpression(path.node, "hidden");
        if (t.isUnaryExpression(hidden, { operator: "!" }) && isState(hidden.argument, path.scope, state)) {
          found = hasContents(path.node, true) && exposedAncestors(path, true) !== undefined;
          return;
        }
        if (!stylesheets.length || concealed(element.attrs) || owns(element.attrs, "style")) return;
        const expression = jsxAttributeExpression(path.node, "className");
        if (!expression) return;
        const off = classValue(expression, path.scope, state, false);
        const on = classValue(expression, path.scope, state, true);
        if (off === undefined || on === undefined || off === on) return;
        const ancestors = exposedAncestors(path, true);
        if (!ancestors || !hasContents(path.node)) return;
        reveals ??= createHoverReveal(stylesheets);
        found = reveals([{ ...element, attrs: { ...element.attrs, class: off } }, ...ancestors],
          [{ ...element, attrs: { ...element.attrs, class: on } }, ...ancestors]);
      },
    });
    return found;
  }

  return {
    name: ruleName,
    enterJsx(path): LintResult[] {
      const opening = path.get("openingElement");
      const hover = opening.get("attributes").filter(attribute => attribute.isJSXAttribute()
        && t.isJSXIdentifier(attribute.node.name) && hoverEvents.has(attribute.node.name.name));
      if (!hover.length || hasAlternativeHandler(path)) return [];
      const trigger = jsxEvidence(path.node);
      if (!trigger || concealed(trigger.attrs) || !exposedAncestors(path, true)) return [];
      for (const attribute of hover) {
        if (!attribute.isJSXAttribute()) continue;
        const state = stateShownOnlyByHover(attribute);
        if (!state || !stateRevealsContent(path, state)) continue;
        return [{
          rule: ruleName, line: 0, column: 0, offset: opening.node.start ?? undefined,
          message: "Content is revealed on pointer hover. Make it available to keyboard users through focus or a keyboard-operable control.",
        }];
      }
      return [];
    },
  };
}
