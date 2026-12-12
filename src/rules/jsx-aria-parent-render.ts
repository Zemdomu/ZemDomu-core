import type { NodePath } from "@babel/traverse";
import * as t from "@babel/types";
import { boundJsxValue } from "./combobox-jsx-evidence";

type ElementPath = NodePath<t.JSXElement>;

export interface JsxParentPath {
  ancestors: ElementPath[];
  complete: boolean;
  root: t.Node;
}

function isReactFragment(path: ElementPath): boolean {
  const name = path.node.openingElement.name;
  if (t.isJSXMemberExpression(name) && t.isJSXIdentifier(name.object) && t.isJSXIdentifier(name.property, { name: "Fragment" })) {
    const binding = path.scope.getBinding(name.object.name)?.path;
    return !!binding && (binding.isImportDefaultSpecifier() || binding.isImportNamespaceSpecifier())
      && binding.parentPath.isImportDeclaration() && binding.parentPath.node.source.value === "react";
  }
  if (!t.isJSXIdentifier(name)) return false;
  const binding = path.scope.getBinding(name.name)?.path;
  return !!binding?.isImportSpecifier() && t.isIdentifier(binding.node.imported, { name: "Fragment" })
    && binding.parentPath.isImportDeclaration() && binding.parentPath.node.source.value === "react";
}

function mapCall(fn: NodePath): NodePath<t.CallExpression> | undefined {
  const call = fn.parentPath;
  if (fn.isArrowFunctionExpression() && call?.isCallExpression() && fn.listKey === "arguments" && fn.key === 0
    && t.isMemberExpression(call.node.callee) && !call.node.callee.computed
    && t.isIdentifier(call.node.callee.property, { name: "map" })) return call;
}

function usesOfValue(parent: NodePath, child: NodePath): readonly NodePath[] | undefined {
  if (parent.isVariableDeclarator() && child.key === "init" && t.isIdentifier(parent.node.id)) {
    const binding = parent.scope.getBinding(parent.node.id.name);
    if (binding?.constant) return binding.referencePaths;
  }
  if (parent.isAssignmentExpression({ operator: "=" }) && child.key === "right" && t.isIdentifier(parent.node.left)) {
    const binding = parent.scope.getBinding(parent.node.left.name);
    if (binding?.path.isVariableDeclarator() && !binding.path.node.init && binding.constantViolations.length === 1
      && binding.constantViolations[0] === parent) return binding.referencePaths;
  }
}

function privateMethodCalls(method: NodePath<t.ClassMethod>): NodePath<t.CallExpression>[] {
  const key = method.node.key;
  const container = method.parentPath.parentPath;
  if (method.node.accessibility !== "private" || !t.isIdentifier(key) || method.node.computed || method.node.static
    || !container || (!container.isClassDeclaration() && !container.isClassExpression())) return [];
  const calls: NodePath<t.CallExpression>[] = [];
  container.traverse({
    Class(path) { path.skip(); },
    CallExpression(path) {
      const callee = path.node.callee;
      if (t.isMemberExpression(callee) && !callee.computed && t.isThisExpression(callee.object)
        && t.isIdentifier(callee.property, { name: key.name })) {
        const owner = path.findParent(parent => parent.isFunction() && !parent.isArrowFunctionExpression());
        if (owner?.isClassMethod() && owner.parentPath === method.parentPath && owner !== method) calls.push(path);
      }
    },
  });
  return calls;
}

// A target may be authored in a row helper and rendered by a map under a
// different JSX ancestor. Only follow returned markup and local bindings.
export function jsxParentPaths(element: ElementPath): JsxParentPath[] {
  const results: JsxParentPath[] = [];
  const active = new Set<t.Node>();
  let pathsVisited = 0;
  function follow(start: NodePath, ancestors: ElementPath[]): void {
    if (active.has(start.node) || active.size >= 24 || ++pathsVisited > 64) return;
    active.add(start.node);
    let child = start;
    let parents = ancestors;
    for (let parent = child.parentPath; parent; child = parent, parent = parent.parentPath) {
      if (parent.isJSXElement()) {
        if (!isReactFragment(parent)) parents = [...parents, parent];
      } else if (parent.isReturnStatement() || (parent.isArrowFunctionExpression() && child.key === "body")) {
        const fn = parent.isReturnStatement() ? parent.getFunctionParent() : parent;
        const mapped = fn && mapCall(fn);
        if (mapped) follow(mapped, parents);
        else if (fn?.isClassMethod() && fn.node.accessibility === "private") {
          for (const call of privateMethodCalls(fn)) follow(call, parents);
        } else if (!fn?.parentPath?.isCallExpression() && !fn?.parentPath?.isJSXExpressionContainer()) {
          results.push({
            ancestors: parents,
            complete: parents.some(ancestor => t.isJSXIdentifier(ancestor.node.openingElement.name, { name: "html" })),
            root: child.node,
          });
        }
        break;
      } else if (parent.isExpressionStatement() && parent.parentPath?.isProgram()) {
        results.push({ ancestors: parents, complete: true, root: child.node });
        break;
      } else if (parent.isLogicalExpression({ operator: "&&" }) && child.key === "right") {
        if (t.isBooleanLiteral(boundJsxValue(parent.node.left, parent), { value: false })) break;
      } else if (parent.isConditionalExpression() && (child.key === "consequent" || child.key === "alternate")) {
        const test = boundJsxValue(parent.node.test, parent);
        if (t.isBooleanLiteral(test) && test.value !== (child.key === "consequent")) break;
      } else if (!parent.isJSXFragment() && !parent.isJSXExpressionContainer()) {
        for (const reference of usesOfValue(parent, child) ?? []) follow(reference, parents);
        break;
      }
    }
    active.delete(start.node);
  }
  follow(element, []);
  return results;
}
