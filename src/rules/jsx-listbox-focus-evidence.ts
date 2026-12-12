import type { Binding, NodePath } from "@babel/traverse";
import * as t from "@babel/types";
import { getJsxAttribute } from "./utils";
import { bindingOf, localFunction, reactImport, singleReturn, stableValue } from "./jsx-listbox-empty-source";
import type { ComponentParameter, ExpressionAt } from "./jsx-listbox-empty-source";

type Props = ReadonlyMap<Binding, ComponentParameter>;

export const uncertainProps = new Set([
  "hidden", "inert", "aria-hidden", "aria-busy", "aria-owns", "style", "dangerouslySetInnerHTML", "children",
]);

function safePropsObject(node: t.Node | null | undefined): node is t.ObjectExpression {
  return t.isObjectExpression(node) && node.properties.every(prop => {
    if (!t.isObjectProperty(prop) || prop.computed) return false;
    const key = t.isIdentifier(prop.key) ? prop.key.name : t.isStringLiteral(prop.key) ? prop.key.value : undefined;
    return key !== undefined && key !== "__proto__" && !uncertainProps.has(key);
  });
}

function objectFocus({ node, scope }: ExpressionAt): ExpressionAt | undefined {
  if (!safePropsObject(node)) return;
  const property = [...node.properties].reverse().find(prop => t.isObjectProperty(prop)
    && (t.isIdentifier(prop.key, { name: "onFocus" }) || t.isStringLiteral(prop.key, { value: "onFocus" })));
  if (t.isObjectProperty(property)) return { node: property.value, scope };
}

function knownEnabled({ node, scope }: ExpressionAt, params: Props): boolean {
  if (t.isBooleanLiteral(node)) return node.value;
  if (t.isUnaryExpression(node, { operator: "!" })) {
    const binding = bindingOf({ node: node.argument, scope });
    const value = stableValue({ node: node.argument, scope }).node;
    return t.isBooleanLiteral(value, { value: false })
      || (!!binding && t.isBooleanLiteral(params.get(binding)?.fallback, { value: false }));
  }
  return false;
}

function focusHandler(root: NodePath<t.JSXElement>, params: Props): ExpressionAt | undefined {
  const { openingElement: opening } = root.node;
  const direct = getJsxAttribute(opening, "onFocus")?.value;
  const spreads = opening.attributes.filter(attr => t.isJSXSpreadAttribute(attr));
  if (t.isJSXExpressionContainer(direct) && spreads.length === 0) return { node: direct.expression, scope: root.scope };
  if (direct || spreads.length !== 1) return;
  const spread = spreads[0];
  if (!t.isJSXSpreadAttribute(spread)) return;
  const binding = bindingOf({ node: spread.argument, scope: root.scope });
  if (binding?.constant) return objectFocus(stableValue({ node: spread.argument, scope: root.scope }));
  if (!binding?.path.isVariableDeclarator() || !safePropsObject(binding.path.node.init)
    || binding.constantViolations.length !== 1) return;
  const update = binding.constantViolations[0];
  const branch = update.parentPath?.parentPath;
  const condition = branch?.parentPath;
  if (!update.isAssignmentExpression({ operator: "=" }) || !branch?.isBlockStatement()
    || branch.node.body.length !== 1 || !condition?.isIfStatement() || branch.key !== "consequent"
    || condition.node.alternate || condition.parentPath !== binding.path.parentPath.parentPath
    || !knownEnabled({ node: condition.node.test, scope: condition.scope }, params)) return;
  const { right } = update.node;
  if (!t.isCallExpression(right) || !t.isMemberExpression(right.callee) || right.callee.computed
    || !t.isIdentifier(right.callee.object, { name: "Object" }) || update.scope.getBinding("Object")
    || !t.isIdentifier(right.callee.property, { name: "assign" }) || right.arguments.length !== 3
    || !t.isObjectExpression(right.arguments[0]) || right.arguments[0].properties.length !== 0
    || bindingOf({ node: right.arguments[1], scope: update.scope }) !== binding) return;
  return objectFocus({ node: right.arguments[2], scope: update.scope });
}

function memberPath(node: t.Node | null | undefined, names: readonly string[]): t.Node | undefined {
  if (names.length === 0) return node ?? undefined;
  if ((!t.isMemberExpression(node) && !t.isOptionalMemberExpression(node)) || node.computed
    || !t.isIdentifier(node.property, { name: names[names.length - 1] })) return;
  return memberPath(node.object, names.slice(0, -1));
}

function includesFocusCheck({ node, scope }: ExpressionAt, ref: Binding | undefined, params: Props): boolean {
  if (knownEnabled({ node, scope }, params)) return true;
  if (t.isLogicalExpression(node, { operator: "||" })) {
    return includesFocusCheck({ node: node.left, scope }, ref, params)
      || includesFocusCheck({ node: node.right, scope }, ref, params);
  }
  if (!ref || !t.isCallExpression(node) || node.arguments.length !== 0) return false;
  const helper = localFunction({ node: node.callee, scope });
  const result = helper && singleReturn(helper);
  if (!result || !t.isBinaryExpression(result.node, { operator: "===" })) return false;
  const current = memberPath(result.node.left, ["current"]);
  const focused = memberPath(result.node.right, ["current", "ownerDocument", "activeElement"]);
  return current !== undefined && focused !== undefined
    && bindingOf({ node: current, scope: result.scope }) === ref
    && bindingOf({ node: focused, scope: result.scope }) === ref;
}

/** Find an opening transition that can run with an empty collection. */
export function focusCanOpenListbox(
  root: NodePath<t.JSXElement>, state: Binding, ref: Binding | undefined, params: Props,
): { flag?: string } | undefined {
  const declarator = state.path;
  if (!state.constant || !declarator.isVariableDeclarator()) return;
  const { id, init } = declarator.node;
  if (!t.isArrayPattern(id) || bindingOf({ node: id.elements[0], scope: declarator.scope }) !== state
    || !t.isCallExpression(init) || !reactImport({ node: init.callee, scope: declarator.scope }, "useState")) return;
  const setter = bindingOf({ node: id.elements[1], scope: declarator.scope });
  const target = focusHandler(root, params);
  const handler = target && localFunction(target);
  if (!setter?.constant || !handler) return;
  const uses = setter.referencePaths.filter(ref => ref.getFunctionParent() === handler);
  if (uses.length !== 1) return;
  const call = uses[0].parentPath;
  if (!call?.isCallExpression() || call.node.callee !== uses[0].node || call.node.arguments.length !== 1) return;
  for (let child: NodePath = call; child.parentPath && child.parentPath !== handler; child = child.parentPath) {
    const parent = child.parentPath;
    if (parent.isIfStatement()) {
      if (child.key !== "consequent" || !includesFocusCheck({ node: parent.node.test, scope: parent.scope }, ref, params)) return;
    } else if (parent.isBlockStatement()) {
      if (parent.node.body.slice(0, Number(child.key)).some(statement => t.isReturnStatement(statement) || t.isThrowStatement(statement))) return;
    } else if (!parent.isExpressionStatement() && !parent.isReturnStatement()) return;
  }
  const opening = call.node.arguments[0];
  if (t.isBooleanLiteral(opening, { value: true })) return {};
  const first = t.isLogicalExpression(opening, { operator: "||" }) ? opening.left : opening;
  const binding = bindingOf({ node: first, scope: call.scope });
  const flag = binding && params.get(binding);
  return flag && t.isBooleanLiteral(flag.fallback) ? { flag: flag.name } : undefined;
}
