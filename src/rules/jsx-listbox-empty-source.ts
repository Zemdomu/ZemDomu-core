import type { Binding, NodePath, Scope } from "@babel/traverse";
import * as t from "@babel/types";

export type RenderFunction = t.FunctionDeclaration | t.FunctionExpression | t.ArrowFunctionExpression;
export type RenderFunctionPath = NodePath<RenderFunction>;
export type ExpressionAt = { node: t.Node | null | undefined; scope: Scope };
export type ComponentParameter = { name: string; fallback?: t.Expression };

export function bindingOf({ node, scope }: ExpressionAt): Binding | undefined {
  return t.isIdentifier(node) ? scope.getBinding(node.name) : undefined;
}

export function stableValue(value: ExpressionAt): ExpressionAt {
  const seen = new Set<Binding>();
  while (true) {
    const binding = bindingOf(value);
    if (!binding?.constant || !binding.path.isVariableDeclarator() || !binding.path.node.init || seen.has(binding)) return value;
    seen.add(binding);
    value = { node: binding.path.node.init, scope: binding.path.scope };
  }
}

export function localFunction(value: ExpressionAt): RenderFunctionPath | undefined {
  const binding = bindingOf(value);
  if (binding?.constant && binding.path.isFunctionDeclaration()) return binding.path;
  const resolved = binding?.constant && binding.path.isVariableDeclarator() ? binding.path.get("init") : undefined;
  if (resolved?.isArrowFunctionExpression() || resolved?.isFunctionExpression()) return resolved;
}

export function singleReturn(fn: RenderFunctionPath): ExpressionAt | undefined {
  const body = fn.get("body");
  if (!body.isBlockStatement()) return { node: body.node, scope: body.scope };
  const statements = body.get("body");
  const last = statements[statements.length - 1];
  if (!last?.isReturnStatement() || statements.slice(0, -1).some(statement =>
    !statement.isVariableDeclaration() && !statement.isFunctionDeclaration() && !statement.isExpressionStatement())) return;
  return { node: last.node.argument, scope: last.scope };
}

export function reactImport(value: ExpressionAt, member: string): boolean {
  const binding = bindingOf(value)?.path;
  return !!binding?.isImportSpecifier() && t.isIdentifier(binding.node.imported, { name: member })
    && binding.parentPath.isImportDeclaration()
    && ["react", "@wordpress/element"].includes(binding.parentPath.node.source.value);
}

export function componentParameters(fn: RenderFunctionPath): Map<Binding, ComponentParameter> {
  const first = fn.node.params[0];
  let pattern = t.isObjectPattern(first) ? first : undefined;
  if (t.isIdentifier(first) && t.isBlockStatement(fn.node.body)) {
    for (const statement of fn.node.body.body) {
      if (!t.isVariableDeclaration(statement, { kind: "const" })) continue;
      const destructuring = statement.declarations.find(declaration => t.isObjectPattern(declaration.id)
        && t.isIdentifier(declaration.init, { name: first.name }));
      if (destructuring && t.isObjectPattern(destructuring.id) && fn.scope.getBinding(first.name)?.constant) {
        pattern = destructuring.id;
        break;
      }
    }
  }
  const result = new Map<Binding, ComponentParameter>();
  for (const property of pattern?.properties ?? []) {
    if (!t.isObjectProperty(property) || property.computed) continue;
    const name = t.isIdentifier(property.key) ? property.key.name : t.isStringLiteral(property.key) ? property.key.value : undefined;
    const local = t.isAssignmentPattern(property.value) ? property.value.left : property.value;
    const binding = t.isIdentifier(local) ? fn.scope.getBinding(local.name) : undefined;
    if (name && binding?.constant) result.set(binding, {
      name, fallback: t.isAssignmentPattern(property.value) ? property.value.right : undefined,
    });
  }
  return result;
}

function isEmptyLiteral(node: t.Node | null | undefined): boolean {
  return t.isArrayExpression(node) && node.elements.length === 0;
}

function emptyArrayCall(node: t.Node | null | undefined) {
  if (!t.isCallExpression(node) || !t.isMemberExpression(node.callee) || node.callee.computed
    || !t.isIdentifier(node.callee.property)) return;
  return { receiver: node.callee.object, method: node.callee.property.name, args: node.arguments };
}

function inertArgument(node: t.Node): boolean {
  return t.isIdentifier(node) || t.isNumericLiteral(node) || t.isStringLiteral(node)
    || t.isBooleanLiteral(node) || t.isNullLiteral(node) || t.isArrowFunctionExpression(node) || t.isFunctionExpression(node);
}

function mayMutateKnownArrays({ node, scope }: ExpressionAt, known: Set<Binding>): boolean {
  if (!node) return false;
  let mayMutate = false;
  t.traverseFast(node, candidate => {
    if (mayMutate || (!t.isCallExpression(candidate) && !t.isOptionalCallExpression(candidate)
      && !t.isNewExpression(candidate) && !t.isAssignmentExpression(candidate) && !t.isUpdateExpression(candidate)
      && !t.isUnaryExpression(candidate, { operator: "delete" }))) return;
    t.traverseFast(candidate, reference => {
      const binding = bindingOf({ node: reference, scope });
      if (binding && known.has(binding)) mayMutate = true;
    });
  });
  return mayMutate;
}

// Prove one concrete empty-input case. Only array operations that preserve
// emptiness are interpreted, and an unknown conditional must preserve it on both paths.
export function canUseEmptyArray(value: ExpressionAt, parameters: ReadonlyMap<Binding, ComponentParameter>): boolean {
  const emptyDefaults = new Set([...parameters].filter(([, param]) => isEmptyLiteral(param.fallback)).map(([binding]) => binding));
  const functions = new Set<t.Node>();
  const evaluating = new Set<Binding>();
  const alwaysEmpty = ({ node, scope }: ExpressionAt, known: Set<Binding>, insideHelper: boolean): boolean => {
    if (isEmptyLiteral(node)) return true;
    const binding = bindingOf({ node, scope });
    if (binding) {
      if (known.has(binding)) return true;
      if (insideHelper || !binding.constant || !binding.path.isVariableDeclarator() || evaluating.has(binding)) return false;
      evaluating.add(binding);
      const result = alwaysEmpty({ node: binding.path.node.init, scope: binding.path.scope }, known, false);
      evaluating.delete(binding);
      return result;
    }
    const method = emptyArrayCall(node);
    if (method) {
      if (method.args.some(arg => t.isSpreadElement(arg)) || !alwaysEmpty({ node: method.receiver, scope }, known, insideHelper)) return false;
      if (method.method === "concat") return method.args.every(arg => alwaysEmpty({ node: arg, scope }, known, insideHelper));
      return ["filter", "map", "slice"].includes(method.method) && method.args.every(inertArgument);
    }
    if (!t.isCallExpression(node) || insideHelper) return false;
    const helper = localFunction({ node: node.callee, scope });
    if (!helper || helper.node.async || helper.node.generator || functions.has(helper.node)) return false;
    functions.add(helper.node);
    const local = new Set(known);
    for (const [index, param] of helper.node.params.entries()) {
      const target = t.isAssignmentPattern(param) ? param.left : param;
      const init = node.arguments[index];
      const source = init ? { node: init, scope } : { node: t.isAssignmentPattern(param) ? param.right : undefined, scope: helper.scope };
      const binding = bindingOf({ node: target, scope: helper.scope });
      if (binding && alwaysEmpty(source, known, true)) local.add(binding);
    }
    const body = helper.get("body");
    const result = body.isBlockStatement() ? evaluateBody(body.get("body"), local)
      : alwaysEmpty({ node: body.node, scope: body.scope }, local, true);
    functions.delete(helper.node);
    return result;
  };

  function applyStatement(statement: NodePath<t.Statement>, known: Set<Binding>): boolean {
    const { node, scope } = statement;
    if (t.isVariableDeclaration(node)) {
      for (const declaration of node.declarations) {
        const binding = bindingOf({ node: declaration.id, scope });
        if (!binding) return false;
        if (alwaysEmpty({ node: declaration.init, scope }, known, true)) known.add(binding);
        else if (mayMutateKnownArrays({ node: declaration.init, scope }, known)) return false;
      }
      return true;
    }
    if (statement.isIfStatement()) {
      if (mayMutateKnownArrays({ node: statement.node.test, scope }, known)) return false;
      const yes = new Set(known), no = new Set(known);
      const alternate = statement.get("alternate");
      if (!applyStatement(statement.get("consequent"), yes) || (alternate.isStatement() && !applyStatement(alternate, no))) return false;
      known.clear();
      for (const binding of yes) if (no.has(binding)) known.add(binding);
      return true;
    }
    if (statement.isBlockStatement()) return statement.get("body").every(child => applyStatement(child, known));
    if (!t.isExpressionStatement(node)) return false;
    const expression = node.expression;
    if (t.isAssignmentExpression(expression, { operator: "=" })) {
      const binding = bindingOf({ node: expression.left, scope });
      if (!binding || binding.scope.getFunctionParent() !== scope.getFunctionParent()) return false;
      const empty = alwaysEmpty({ node: expression.right, scope }, known, true);
      if (empty) known.add(binding);
      else {
        if (mayMutateKnownArrays({ node: expression.right, scope }, known)) return false;
        known.delete(binding);
      }
      return true;
    }
    const method = emptyArrayCall(expression);
    return method?.method === "forEach" && method.args.every(inertArgument)
      && alwaysEmpty({ node: method.receiver, scope }, known, true);
  }

  function evaluateBody(statements: NodePath<t.Statement>[], known: Set<Binding>): boolean {
    const last = statements[statements.length - 1];
    return !!last?.isReturnStatement() && statements.slice(0, -1).every(statement => applyStatement(statement, known))
      && alwaysEmpty({ node: last.node.argument, scope: last.scope }, known, true);
  }

  return alwaysEmpty(value, emptyDefaults, false);
}
