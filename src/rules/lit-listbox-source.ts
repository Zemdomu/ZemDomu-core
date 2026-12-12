import { parse } from "@babel/parser";
import traverse from "@babel/traverse";
import * as t from "@babel/types";
import fs from "node:fs/promises";
import path from "node:path";
import { ComponentPathResolver } from "../component-path-resolver";
import { parse as parseMarkup } from "../simpleHtmlParser";
import type { ElementNode } from "../simpleHtmlParser";

type Fn = t.ClassMethod | t.FunctionDeclaration | t.ArrowFunctionExpression | t.FunctionExpression;
type Member = t.ClassMethod | t.ClassProperty;
export type Module = ReturnType<typeof litModule>;
export type LitClass = t.ClassDeclaration | t.ClassExpression;
export type Facts = ReadonlyMap<string, unknown>;
export const unknown = Symbol("unknown Lit value");

export function litModule(ast: t.File, file: string) {
  const declarations = ast.program.body.flatMap<t.Node>(node => t.isExportNamedDeclaration(node) || t.isExportDefaultDeclaration(node)
    ? node.declaration ? [node.declaration] : [] : [node]);
  const imports = new Map<string, { source: string; name: string }>();
  const importReferences = new Map<t.Node, { source: string; name: string }>();
  const dependencies: string[] = [];
  for (const node of declarations) {
    if (!t.isImportDeclaration(node) || node.importKind === "type") continue;
    dependencies.push(node.source.value);
    for (const specifier of node.specifiers) {
      if (t.isImportSpecifier(specifier) && specifier.importKind !== "type") imports.set(specifier.local.name, {
        source: node.source.value,
        name: name(specifier.imported) ?? "",
      });
    }
  }
  const constants = new Map(declarations.flatMap(node => t.isVariableDeclaration(node, { kind: "const" })
    ? node.declarations.flatMap(entry => t.isIdentifier(entry.id) && entry.init ? [[entry.id.name, entry.init] as const] : []) : []));
  if (imports.size) traverse(ast, {
    Program(program) {
      for (const [local, entry] of imports) {
        const binding = program.scope.getBinding(local);
        if (binding?.constant) for (const reference of binding.referencePaths) importReferences.set(reference.node, entry);
      }
      program.stop();
    },
  });
  return { file, declarations, importReferences, dependencies, constants };
}

export function name(node: t.Node | null | undefined): string | undefined {
  return t.isIdentifier(node) ? node.name : t.isStringLiteral(node) ? node.value : undefined;
}

export function imported(module: Module, expression: t.Node | null | undefined, source: string, member: string): boolean {
  const entry = expression && module.importReferences.get(expression);
  return !!entry && (entry.source === source || entry.source === source + ".js") && entry.name === member;
}

export function registration(module: Module, component: LitClass): string | undefined {
  for (const decorator of component.decorators ?? []) {
    const call = decorator.expression;
    if (t.isCallExpression(call) && imported(module, call.callee, "lit/decorators", "customElement")
      && call.arguments.length === 1 && t.isStringLiteral(call.arguments[0])) return call.arguments[0].value;
  }
}

export function member(component: LitClass, key: string): Member | undefined {
  return component.body.body.find((part): part is Member =>
    (t.isClassMethod(part) || t.isClassProperty(part)) && !part.static && !part.computed && name(part.key) === key);
}

export function method(component: LitClass, key: string): Fn | undefined {
  const part = member(component, key);
  if (t.isClassMethod(part) && part.kind === "method" && !part.generator) return part;
  if (t.isClassProperty(part) && (t.isArrowFunctionExpression(part.value) || t.isFunctionExpression(part.value))) return part.value;
}

export function property(node: t.Node | null | undefined): string | undefined {
  if ((t.isMemberExpression(node) || t.isOptionalMemberExpression(node)) && t.isThisExpression(node.object) && !node.computed) {
    return name(node.property);
  }
}

export function value(node: t.Node | null | undefined, module: Module, facts: Facts): unknown {
  if (t.isStringLiteral(node) || t.isBooleanLiteral(node) || t.isNumericLiteral(node)) return node.value;
  if (t.isNullLiteral(node)) return null;
  if (t.isIdentifier(node)) {
    if (facts.has(node.name)) return facts.get(node.name);
    const constant = module.constants.get(node.name);
    if (t.isStringLiteral(constant) || t.isBooleanLiteral(constant) || t.isNumericLiteral(constant)) return constant.value;
    if (node.name === "undefined") return undefined;
  }
  const key = property(node);
  if (key && facts.has("this." + key)) return facts.get("this." + key);
  if (t.isMemberExpression(node) || t.isOptionalMemberExpression(node)) {
    const receiver = value(node.object, module, facts);
    if (node.optional && receiver == null) return undefined;
    if (receiver instanceof Map && !node.computed) return receiver.get(name(node.property));
  }
  if (t.isOptionalCallExpression(node) && node.optional && value(node.callee, module, facts) == null) return undefined;
  if (t.isUnaryExpression(node)) {
    const arg = value(node.argument, module, facts);
    if (arg !== unknown && node.operator === "!") return !arg;
    if (arg !== unknown && node.operator === "typeof") return typeof arg;
  }
  if (t.isBinaryExpression(node)) {
    const left = value(node.left, module, facts), right = value(node.right, module, facts);
    if (left !== unknown && right !== unknown) {
      if (node.operator === "===") return left === right;
      if (node.operator === "!==") return left !== right;
    }
  }
  if (t.isLogicalExpression(node)) {
    const left = value(node.left, module, facts);
    if (left !== unknown) {
      if (node.operator === "&&") return left ? value(node.right, module, facts) : left;
      if (node.operator === "||") return left ? left : value(node.right, module, facts);
      if (node.operator === "??") return left ?? value(node.right, module, facts);
    }
    const right = value(node.right, module, facts);
    if (right !== unknown && ((node.operator === "&&" && !right) || (node.operator === "||" && right))) return right;
  }
  return unknown;
}

export type Gate = { test: t.Expression; when: boolean };
export function possible(gates: readonly Gate[], module: Module, facts: Facts): boolean {
  return gates.every(({ test, when }) => {
    const result = value(test, module, facts);
    return result === unknown || !!result === when;
  });
}

/** Follow a render method's direct return and early conditional returns. */
export function returns(fn: Fn): Array<{ expression: t.Expression; gates: Gate[] }> {
  if (!t.isBlockStatement(fn.body)) return fn.body ? [{ expression: fn.body, gates: [] }] : [];
  const result: Array<{ expression: t.Expression; gates: Gate[] }> = [];
  const gates: Gate[] = [];
  for (const statement of fn.body.body) {
    if (t.isReturnStatement(statement)) {
      if (statement.argument) result.push({ expression: statement.argument, gates: [...gates] });
      break;
    }
    if (!t.isIfStatement(statement) || statement.alternate) continue;
    const branch = t.isBlockStatement(statement.consequent) && statement.consequent.body.length === 1
      ? statement.consequent.body[0] : statement.consequent;
    if (!t.isReturnStatement(branch)) continue;
    if (branch.argument) result.push({ expression: branch.argument, gates: [...gates, { test: statement.test, when: true }] });
    gates.push({ test: statement.test, when: false });
  }
  return result;
}

const marker = (index: number) => `zmd-lit-hole-${index}-end`;
const markers = /zmd-lit-hole-(\d+)-end/g;
export function template(node: t.Node, module: Module) {
  if (!t.isTaggedTemplateExpression(node) || !imported(module, node.tag, "lit", "html")
    || node.quasi.quasis.some(part => part.value.raw.includes("zmd-lit-hole-"))) return;
  let markup = "";
  const parts: Array<{ start: number; end: number; source: number }> = [];
  node.quasi.quasis.forEach((part, index) => {
    parts.push({ start: markup.length, end: markup.length + part.value.raw.length, source: part.start ?? 0 });
    markup += part.value.raw;
    if (index < node.quasi.expressions.length) markup += marker(index);
  });
  const expressions = node.quasi.expressions;
  return {
    root: parseMarkup(markup).children,
    attr: (text: string | undefined): t.Expression | undefined => {
      const match = text?.match(/^zmd-lit-hole-(\d+)-end$/);
      const expression = match ? expressions[Number(match[1])] : undefined;
      return t.isExpression(expression) ? expression : undefined;
    },
    children: (text: string) => [...text.matchAll(markers)].map(match => expressions[Number(match[1])]),
    offset: (element: ElementNode) => {
      const part = parts.find(entry => entry.start <= element.startIndex && element.startIndex < entry.end);
      return part ? part.source + element.startIndex - part.start : undefined;
    },
  };
}

export type Rendered = {
  node: ElementNode;
  markup: NonNullable<ReturnType<typeof template>>;
  gates: readonly Gate[];
  ancestors: readonly Rendered[];
};

/** Visit authored Lit elements and outlets fed by local render methods. */
export function rendered(module: Module, component: LitClass, initial: string): Rendered[] {
  const result: Rendered[] = [];
  const active = new Set<string>();
  function visitMethod(key: string, gates: readonly Gate[], ancestors: readonly Rendered[]) {
    const fn = method(component, key);
    if (!fn || active.has(key) || active.size >= 8) return;
    active.add(key);
    for (const entry of returns(fn)) visit(entry.expression, [...gates, ...entry.gates], ancestors);
    active.delete(key);
  }
  function visit(expression: t.Node, gates: readonly Gate[], ancestors: readonly Rendered[]) {
    if (t.isConditionalExpression(expression)) {
      visit(expression.consequent, [...gates, { test: expression.test, when: true }], ancestors);
      visit(expression.alternate, [...gates, { test: expression.test, when: false }], ancestors);
    } else if (t.isLogicalExpression(expression, { operator: "&&" })) {
      visit(expression.right, [...gates, { test: expression.left, when: true }], ancestors);
    } else if (t.isCallExpression(expression) && expression.arguments.every(arg => t.isBooleanLiteral(arg))) {
      const local = property(expression.callee);
      if (local) visitMethod(local, gates, ancestors);
    } else {
      const markup = template(expression, module);
      if (!markup) return;
      function walk(children: Array<ElementNode["children"][number]>, parents: readonly Rendered[]) {
        for (const child of children) {
          if (child.type === "element") {
            if (child.tagName.includes("zmd-lit-hole-")) continue;
            const entry = { node: child, markup: markup!, gates, ancestors: parents };
            result.push(entry);
            walk(child.children, [...parents, entry]);
          } else if (child.type === "text") {
            for (const expression of markup!.children(child.text)) visit(expression, gates, parents);
          }
        }
      }
      walk(markup.root, ancestors);
    }
  }
  visitMethod(initial, [], []);
  return result;
}

export function localModules(root: string) {
  const resolver = new ComponentPathResolver(root);
  const boundary = fs.realpath(root).catch(() => undefined);
  const cache = new Map<string, Promise<Module | undefined>>();
  async function load(module: Module, specifier: string): Promise<Module | undefined> {
    if (!specifier.startsWith(".")) return;
    try {
      const file = await resolver.resolve(specifier, module.file);
      const realRoot = await boundary;
      if (!file || !realRoot) return;
      const real = await fs.realpath(file);
      const relative = path.relative(realRoot, real);
      if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)
        || relative.split(path.sep).includes("node_modules") || !/\.[cm]?[jt]sx?$/.test(real)) return;
      if (!cache.has(real)) cache.set(real, fs.readFile(real, "utf8").then(source => litModule(parse(source, {
        sourceType: "module", plugins: ["typescript", "jsx", "decorators-legacy"],
      }), real)).catch(() => undefined));
      return cache.get(real);
    } catch { return; }
  }
  async function registered(module: Module, tag: string) {
    const sources = await Promise.all([...new Set(module.dependencies)]
      .filter(specifier => specifier.startsWith(".") && path.basename(specifier).replace(/\.[cm]?[jt]sx?$/, "") === tag)
      .map(specifier => load(module, specifier)));
    const candidates = [module, ...sources].flatMap(source => source ? source.declarations.flatMap(component =>
      t.isClassDeclaration(component) && registration(source, component) === tag ? [{ module: source, component }] : []) : []);
    return candidates.length === 1 ? candidates[0] : undefined;
  }
  return { load, registered };
}
