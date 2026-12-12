import * as t from "@babel/types";
import { concealed, isKnownNativeTag } from "../element-evidence";
import type { LintResult } from "../linter";
import type { ElementNode } from "../simpleHtmlParser";
import { firstConcreteAriaRole } from "./aria-role-tokens";
import { imported, litModule, localModules, member, method, name, possible, property, registration, rendered, returns, template, unknown, value } from "./lit-listbox-source";
import type { Facts, Gate, LitClass, Module, Rendered } from "./lit-listbox-source";

type Sources = ReturnType<typeof localModules>;
type Row = Map<string, unknown>;

function body(fn: ReturnType<typeof method>): t.Statement[] {
  return t.isBlockStatement(fn?.body) ? fn.body.body : [];
}

function assignment(statement: t.Statement) {
  return t.isExpressionStatement(statement) && t.isAssignmentExpression(statement.expression, { operator: "=" })
    ? statement.expression : undefined;
}

function exposure({ node, markup }: Rendered, module: Module, facts: Facts, slotFallback = false) {
  if (["template", "script", "select", "noscript"].includes(node.tagName) || (node.tagName === "slot" && !slotFallback) || concealed(node.attrs)
    || "popover" in node.attrs || "aria-owns" in node.attrs || ("aria-busy" in node.attrs && node.attrs["aria-busy"] !== "false")) return false;
  const style = markup.attr(node.attrs.style);
  if (style && (!t.isCallExpression(style) || !imported(module, style.callee, "lit/directives/style-map", "styleMap")
    || !t.isObjectExpression(style.arguments[0]) || !style.arguments[0].properties.every(prop =>
      t.isObjectProperty(prop) && !prop.computed && name(prop.key)?.startsWith("--")))) return false;
  for (const attr of ["hidden", "inert", "aria-hidden", "aria-busy"]) {
    for (const binding of ["." + attr, "?" + attr]) {
      if (binding in node.attrs && value(markup.attr(node.attrs[binding]), module, facts) !== false) return false;
    }
  }
  return !/(?:^|;)\s*content-visibility\s*:\s*hidden\b/i.test(node.attrs.style ?? "");
}

function dialogState(entry: Rendered, module: Module): t.Expression | true | undefined {
  const { node, markup } = entry;
  if (node.tagName === "dialog") return markup.attr(node.attrs[".open"]) ?? markup.attr(node.attrs["?open"]) ?? markup.attr(node.attrs.open)
    ?? ("open" in node.attrs ? true : undefined);
  const knownPopover = node.tagName === "wa-popover" && module.dependencies.some(source =>
    /^(?:@home-assistant|@awesome\.me)\/webawesome\/dist\/components\/popover\/popover(?:\.js)?$/.test(source));
  if (knownPopover && firstConcreteAriaRole(node.attrs.role ?? "") === "dialog") return markup.attr(node.attrs[".open"]);
}

function openFacts(dialog: Rendered, entries: readonly Rendered[], module: Module, component: LitClass): Facts | undefined {
  const open = dialogState(dialog, module);
  if (open === true || t.isBooleanLiteral(open, { value: true })) return new Map();
  const flag = property(open);
  if (!flag) return;
  const defaults = initialProps(component, module);
  const facts = new Map(defaults).set("this." + flag, true);
  for (const entry of entries) {
    const action = property(entry.markup.attr(entry.node.attrs["@click"]));
    if (!action || !possible(entry.gates, module, defaults)
      || ("disabled" in entry.node.attrs && !entry.markup.attr(entry.node.attrs.disabled))
      || ![...entry.ancestors, entry].every(node => exposure(node, module, defaults, true))) continue;
    const statements = body(method(component, action));
    const writes = statements.map(assignment).filter(write => property(write?.left) === flag);
    if (writes.length !== 1 || !t.isBooleanLiteral(writes[0]?.right, { value: true })) continue;
    const before = statements.slice(0, statements.findIndex(statement => assignment(statement) === writes[0]));
    if (before.some(statement => t.isReturnStatement(statement) || t.isThrowStatement(statement)
      || (t.isIfStatement(statement) && t.isReturnStatement(t.isBlockStatement(statement.consequent)
        ? statement.consequent.body[0] : statement.consequent) && value(statement.test, module, defaults) === true))) continue;
    return facts;
  }
}

function importedDeclaration(module: Module, identifier: t.Node | null | undefined, sources: Sources) {
  const entry = identifier && module.importReferences.get(identifier);
  return entry && sources.load(module, entry.source).then(target => {
    const declaration = target?.declarations.find(node =>
      (t.isClassDeclaration(node) || t.isFunctionDeclaration(node)) && node.id?.name === entry.name
      || t.isVariableDeclaration(node) && node.declarations.some(decl => t.isIdentifier(decl.id, { name: entry.name })));
    return target && declaration ? { module: target, declaration, name: entry.name } : undefined;
  });
}

// A selectable custom element can inherit the host role from a class mixin.
// Require both the role in the returned subclass and the base that applies it.
async function isListbox(entry: Rendered, module: Module, sources: Sources): Promise<boolean> {
  const role = entry.node.attrs.role;
  if (role !== undefined) return firstConcreteAriaRole(role) === "listbox"
    && (isKnownNativeTag(entry.node.tagName) || !!await sources.registered(module, entry.node.tagName));
  const registration = await sources.registered(module, entry.node.tagName);
  const parent = registration?.component.superClass;
  if (!registration || !t.isCallExpression(parent) || parent.arguments.length !== 1) return false;
  const mixin = await importedDeclaration(registration.module, parent.callee, sources);
  const base = await importedDeclaration(registration.module, parent.arguments[0], sources);
  if (!mixin || !base || !t.isVariableDeclaration(mixin.declaration) || !t.isClassDeclaration(base.declaration)) return false;
  const fn = mixin.declaration.declarations.find(decl => t.isIdentifier(decl.id, { name: mixin.name }))?.init;
  if (!t.isArrowFunctionExpression(fn) || !t.isBlockStatement(fn.body) || !t.isIdentifier(fn.params[0])) return false;
  const parameter = fn.params[0].name;
  const subclass = fn.body.body.find((part): part is t.ClassDeclaration =>
    t.isClassDeclaration(part) && t.isIdentifier(part.superClass, { name: parameter }));
  const last = fn.body.body[fn.body.body.length - 1];
  if (!subclass?.id || !t.isReturnStatement(last) || !t.isIdentifier(last.argument, { name: subclass.id.name })) return false;
  if (member(subclass, "render") || member(registration.component, "render")
    || !rendered(base.module, base.declaration, "render").some(({ node, gates }) =>
      node.tagName === "slot" && !("name" in node.attrs) && !gates.length)) return false;
  const connects = body(method(subclass, "connectedCallback"));
  if (connects.length && !connects.some(statement => t.isExpressionStatement(statement)
    && t.isCallExpression(statement.expression) && t.isMemberExpression(statement.expression.callee)
    && t.isSuper(statement.expression.callee.object) && name(statement.expression.callee.property) === "connectedCallback")) return false;
  return subclass.body.body.some(part => t.isClassProperty(part) && t.isStringLiteral(part.value, { value: "listbox" })
    && body(method(base.declaration as LitClass, "connectedCallback")).some(statement => {
      let setsRole = false;
      t.traverseFast(statement, node => {
        if (t.isCallExpression(node) && property(node.callee) === "setAttribute"
          && t.isStringLiteral(node.arguments[0], { value: "role" }) && property(node.arguments[1]) === name(part.key)) setsRole = true;
      });
      return setsRole;
    }));
}

function initialProps(owner: LitClass, module: Module): Facts {
  const defaults = new Map<string, unknown>();
  for (const field of owner.body.body) {
    if (!t.isClassProperty(field) || field.computed || field.static || field.accessibility === "private" || field.accessibility === "protected"
      || !field.decorators?.some(decorator => t.isCallExpression(decorator.expression)
        && imported(module, decorator.expression.callee, "lit/decorators", "property"))) continue;
    const key = name(field.key);
    const initial = field.value ? value(field.value, module, new Map()) : undefined;
    if (key && initial !== unknown) defaults.set("this." + key, initial);
  }
  return defaults;
}

function forwardedDefaults(entry: Rendered, owner: LitClass, module: Module, opened: Facts): Facts {
  const facts = new Map<string, unknown>();
  const defaults = initialProps(owner, module);
  for (const [attribute, text] of Object.entries(entry.node.attrs)) {
    if (!attribute.startsWith(".")) continue;
    const key = attribute.slice(1);
    const expr = entry.markup.attr(text);
    const forwarded = property(expr);
    if (expr) {
      const known = value(expr, module, opened);
      if (known !== unknown) facts.set("this." + key, known);
      else if (forwarded && defaults.has("this." + forwarded)) facts.set("this." + key, defaults.get("this." + forwarded));
    }
  }
  return facts;
}

function methodBlocks(statements: t.Statement[], gates: Gate[] = []): Array<{ statements: t.Statement[]; gates: Gate[] }> {
  const end = statements.findIndex(statement => t.isReturnStatement(statement) || t.isThrowStatement(statement));
  if (end >= 0) statements = statements.slice(0, end + 1);
  return [{ statements, gates }, ...statements.flatMap(statement => {
    if (!t.isIfStatement(statement)) return [];
    return [statement.consequent, statement.alternate].flatMap((branch, index) => t.isBlockStatement(branch)
      ? methodBlocks(branch.body, [...gates, { test: statement.test, when: index === 0 }]) : []);
  })];
}

async function canReturnEmpty(expression: t.Expression, module: Module, sources: Sources): Promise<boolean> {
  if (t.isArrayExpression(expression)) return expression.elements.length === 0;
  if (!t.isCallExpression(expression)) return false;
  const resolved = await importedDeclaration(module, expression.callee, sources);
  return !!resolved && t.isFunctionDeclaration(resolved.declaration)
    && methodBlocks(body(resolved.declaration)).some(block => possible(block.gates, resolved.module, new Map())
      && block.statements.some(statement => t.isReturnStatement(statement) && t.isArrayExpression(statement.argument)
        && statement.argument.elements.length === 0));
}

function pushArgs(statement: t.Statement, collection: string) {
  const call = t.isExpressionStatement(statement) ? statement.expression : undefined;
  if (t.isCallExpression(call) && t.isMemberExpression(call.callee) && !call.callee.computed
    && t.isIdentifier(call.callee.object, { name: collection }) && name(call.callee.property) === "push") return call.arguments;
}

function emptyAdditions(expression: t.Node, statements: t.Statement[], component: LitClass, module: Module, facts: Facts): boolean {
  const init = statements.find(statement => t.isVariableDeclaration(statement) && statement.declarations.some(decl =>
    t.isIdentifier(expression) && t.isIdentifier(decl.id, { name: expression.name })));
  const call = t.isVariableDeclaration(init) && init.declarations.length === 1 ? init.declarations[0].init : undefined;
  const key = t.isCallExpression(call) && property(call.callee);
  const helper = key && method(component, key);
  const returned = helper && returns(helper);
  if (!returned || returned.length !== 1 || !t.isIdentifier(returned[0].expression) || !t.isBlockStatement(helper.body)) return false;
  const first = helper.body.body[0];
  const decl = t.isVariableDeclaration(first) && first.declarations.length === 1 ? first.declarations[0] : undefined;
  const fallback = decl && decl.init;
  const optional = t.isLogicalExpression(fallback, { operator: "||" }) ? fallback.left : undefined;
  const prop = t.isOptionalCallExpression(optional) && optional.optional && property(optional.callee);
  return !!(decl && t.isIdentifier(decl.id, { name: returned[0].expression.name })
    && prop && facts.has("this." + prop) && facts.get("this." + prop) == null
    && t.isLogicalExpression(fallback) && t.isArrayExpression(fallback.right) && !fallback.right.elements.length
    && helper.body.body.slice(1, -1).every(statement => {
      const call = t.isExpressionStatement(statement) ? statement.expression : undefined;
      return t.isCallExpression(call) && t.isMemberExpression(call.callee) && !call.callee.computed
        && t.isIdentifier(call.callee.object, { name: (decl.id as t.Identifier).name }) && name(call.callee.property) === "forEach"
        && call.arguments.length === 1 && t.isArrowFunctionExpression(call.arguments[0]);
    }));
}

async function emptySearchRows(
  component: LitClass, module: Module, key: string, inputs: Rendered[], initial: Facts, sources: Sources,
): Promise<{ rows: Row[]; facts: Facts } | undefined> {
  const methods = new Set<string>();
  for (const input of inputs) {
    const event = property(input.markup.attr(input.node.attrs["@input"]));
    if (!event || !possible(input.gates, module, initial)
      || ![...input.ancestors, input].every(entry => exposure(entry, module, initial))) continue;
    methods.add(event);
    for (const statement of body(method(component, event))) {
      const call = t.isExpressionStatement(statement) ? statement.expression : undefined;
      const called = t.isCallExpression(call) && property(call.callee);
      if (called) methods.add(called);
    }
  }
  for (const methodName of methods) for (const block of methodBlocks(body(method(component, methodName)))) {
    if (!possible(block.gates, module, initial)) continue;
    for (const [index, statement] of block.statements.entries()) {
      const write = assignment(statement);
      if (!write || property(write.left) !== key || !t.isIdentifier(write.right)) continue;
      const collection = write.right.name;
      const before = block.statements.slice(0, index);
      const start = before.findIndex(stmt => t.isVariableDeclaration(stmt) && stmt.declarations.length === 1
        && t.isIdentifier(stmt.declarations[0].id, { name: collection }));
      const declaration = before[start];
      const init = t.isVariableDeclaration(declaration) && declaration.declarations[0].init;
      if (!init || !await canReturnEmpty(init, module, sources)) continue;
      const rows: Row[] = [];
      const facts = new Map(initial);
      facts.set(collection, new Map([["length", 0]]));
      const middle = before.slice(start + 1);
      const supported = middle.every((step, index) => {
        if (t.isIfStatement(step) && !step.alternate) {
          const enabled = value(step.test, module, facts);
          if (enabled !== unknown && !enabled) return true;
          if (enabled === unknown) return false;
          const inner = t.isBlockStatement(step.consequent) && step.consequent.body.length === 1
            ? step.consequent.body[0] : step.consequent;
          const args = pushArgs(inner, collection);
          if (args?.length !== 1 || !t.isObjectExpression(args[0])) return false;
          const row = new Map<string, unknown>();
          for (const field of args[0].properties) {
            const fieldName = t.isObjectProperty(field) && !field.computed && name(field.key);
            if (!fieldName || !t.isObjectProperty(field)) return false;
            const literal = value(field.value, module, facts);
            if (literal === unknown) return false;
            row.set(fieldName, literal);
          }
          rows.push(row);
          facts.set(collection, new Map([["length", rows.length]]));
          return true;
        }
        if (t.isVariableDeclaration(step) && step.declarations.length === 1 && t.isIdentifier(step.declarations[0].id)) {
          const following = pushArgs(middle[index + 1] ?? step, collection);
          return following?.length === 1 && t.isSpreadElement(following[0])
            && t.isIdentifier(following[0].argument, { name: step.declarations[0].id.name });
        }
        const args = pushArgs(step, collection);
        return args?.length === 1 && t.isSpreadElement(args[0])
          && emptyAdditions(args[0].argument, middle.slice(0, index), component, module, facts);
      });
      if (supported) {
        const search = method(component, methodName);
        const query = search && name(search.params[0]);
        const aliases = new Set(query ? [query] : []);
        for (const statement of body(search)) {
          if (t.isVariableDeclaration(statement, { kind: "const" })) for (const declaration of statement.declarations) {
            const call = declaration.init;
            if (t.isIdentifier(declaration.id) && t.isCallExpression(call) && !call.arguments.length
              && t.isMemberExpression(call.callee) && !call.callee.computed && name(call.callee.property) === "trim"
              && t.isIdentifier(call.callee.object, { name: query })) aliases.add(declaration.id.name);
          }
          const write = assignment(statement);
          const target = property(write?.left);
          if (target && t.isIdentifier(write?.right) && aliases.has(write.right.name)) facts.set("this." + target, "unmatched");
        }
        return { rows, facts };
      }
    }
  }
}

async function passiveTag(tag: string, module: Module, sources: Sources): Promise<boolean> {
  if (isKnownNativeTag(tag)) return tag !== "option" && tag !== "select";
  const registered = await sources.registered(module, tag);
  if (!registered) return false;
  let component = registered.component;
  let owner = registered.module;
  for (let depth = 0; depth < 4; depth++) {
    let opaque = false;
    t.traverseFast(component.body, node => {
      if (t.isTaggedTemplateExpression(node) && /<option\b|\brole\s*=\s*(?:["']?option\b|\$\{)/i.test(node.quasi.quasis.map(part => part.value.raw).join("${")))
        opaque = true;
      if (t.isCallExpression(node) && property(node.callee) === "setAttribute" && t.isStringLiteral(node.arguments[0], { value: "role" })) {
        const field = property(node.arguments[1]);
        const initializer = field ? member(component, field) : undefined;
        const role = t.isClassProperty(initializer) ? initializer.value : node.arguments[1];
        if (!t.isStringLiteral(role) || firstConcreteAriaRole(role.value) === "option") opaque = true;
      }
    });
    if (opaque) return false;
    if (imported(owner, component.superClass, "lit", "LitElement")) return true;
    const base = await importedDeclaration(owner, component.superClass, sources);
    if (!base || !t.isClassDeclaration(base.declaration)) return false;
    component = base.declaration;
    owner = base.module;
  }
  return false;
}

async function rowHasNoOption(
  module: Module, component: LitClass, key: string, row: Row, initial: Facts, sources: Sources,
): Promise<boolean> {
  async function visitMethod(key: string, values: unknown[], depth: number): Promise<boolean> {
    const fn = method(component, key);
    if (!fn || depth >= 8) return false;
    const facts = new Map(initial);
    fn.params.forEach((parameter, index) => { if (t.isIdentifier(parameter)) facts.set(parameter.name, values[index]); });
    const output = returns(fn).filter(entry => possible(entry.gates, module, facts));
    return !!output.length && (await Promise.all(output.map(entry => visit(entry.expression, facts, depth + 1)))).every(Boolean);
  }
  async function visit(expression: t.Node, facts: Facts, depth: number): Promise<boolean> {
    if (t.isConditionalExpression(expression)) {
      const test = await read(expression.test, facts);
      if (test === unknown) return await visit(expression.consequent, facts, depth) && visit(expression.alternate, facts, depth);
      return visit(test ? expression.consequent : expression.alternate, facts, depth);
    }
    const local = t.isCallExpression(expression) && property(expression.callee);
    if (local) return visitMethod(local, (expression as t.CallExpression).arguments.map(arg => value(arg, module, facts)), depth);
    const markup = template(expression, module);
    if (markup) {
      async function safe(nodes: ElementNode["children"]): Promise<boolean> {
        for (const node of nodes) {
          if (node.type === "element") {
            if ("aria-owns" in node.attrs || "aria-busy" in node.attrs || markup!.attr(node.attrs.role)
              || firstConcreteAriaRole(node.attrs.role ?? "") === "option"
              || !await passiveTag(node.tagName, module, sources) || !await safe(node.children)) return false;
          } else if (node.type === "text") {
            for (const hole of markup!.children(node.text)) if (!await visit(hole, facts, depth)) return false;
          }
        }
        return true;
      }
      return safe(markup.root);
    }
    const scalar = value(expression, module, facts);
    return imported(module, expression, "lit", "nothing") || scalar !== unknown && !(scalar instanceof Map);
  }
  async function read(expression: t.Expression, facts: Facts): Promise<unknown> {
    const scalar = value(expression, module, facts);
    const local = t.isCallExpression(expression) && property(expression.callee);
    const fn = local && method(component, local);
    if (!fn || !t.isCallExpression(expression)) return scalar;
    const args = new Map(facts);
    fn.params.forEach((param, index) => { if (t.isIdentifier(param)) args.set(param.name, value(expression.arguments[index], module, facts)); });
    const result = returns(fn);
    return result.length === 1 && !result[0].gates.length ? value(result[0].expression, module, args) : unknown;
  }
  return visitMethod(key, [row, 0], 0);
}

async function emptyListbox(
  renderedChild: Rendered, parent: LitClass, owner: Module, opened: Facts, sources: Sources,
): Promise<boolean> {
  const target = await sources.registered(owner, renderedChild.node.tagName);
  if (!target) return false;
  const { module, component } = target;
  const facts = new Map([...fixedState(component), ...forwardedDefaults(renderedChild, parent, owner, opened)]);
  for (const field of component.body.body) {
    if (!t.isClassProperty(field) || field.computed || field.static || field.value || !field.optional) continue;
    const key = name(field.key);
    if (key && !("." + key in renderedChild.node.attrs) && !(key in renderedChild.node.attrs)) facts.set("this." + key, undefined);
  }
  const entries = rendered(module, component, "render");
  for (const entry of entries) {
    if (!possible(entry.gates, module, facts) || ![...entry.ancestors, entry].every(node => exposure(node, module, facts))) continue;
    const meaningful = entry.node.children.filter(node => node.type !== "comment" && (node.type !== "text" || !!node.text.trim()));
    if (meaningful.length !== 1 || meaningful[0].type !== "text") continue;
    const repeat = entry.markup.attr(meaningful[0].text.trim());
    if (!t.isCallExpression(repeat) || !imported(module, repeat.callee, "lit/directives/repeat", "repeat")
      || repeat.arguments.length !== 3) continue;
    const collection = property(repeat.arguments[0]), renderer = property(repeat.arguments[2]);
    if (!collection || !renderer || !await isListbox(entry, module, sources)) continue;
    const witness = await emptySearchRows(component, module, collection, entries, facts, sources);
    if (witness && (await Promise.all(witness.rows.map(row =>
      rowHasNoOption(module, component, renderer, row, witness.facts, sources)))).every(Boolean)) return true;
  }
  return false;
}

function fixedState(component: LitClass): Facts {
  const facts = new Map<string, unknown>();
  const writes = new Set<string>();
  t.traverseFast(component.body, node => {
    const target = t.isAssignmentExpression(node) ? property(node.left) : t.isUpdateExpression(node) ? property(node.argument) : undefined;
    if (target) writes.add(target);
  });
  for (const field of component.body.body) {
    if (!t.isClassProperty(field) || field.computed || field.static || field.accessibility !== "private") continue;
    const key = name(field.key);
    if (key && !writes.has(key) && t.isBooleanLiteral(field.value)) facts.set("this." + key, field.value.value);
  }
  return facts;
}

export async function inspectLitOpenListboxes(ast: t.File, source: string, file: string, root: string): Promise<LintResult[]> {
  const module = litModule(ast, file);
  const sources = localModules(root);
  const findings = new Map<number, LintResult>();
  for (const component of module.declarations) {
    if (!t.isClassDeclaration(component) || !registration(module, component)) continue;
    const entries = rendered(module, component, "render");
    const fixed = fixedState(component);
    for (const child of entries) {
      if (isKnownNativeTag(child.node.tagName)) continue;
      const dialog = child.ancestors.find(entry => dialogState(entry, module));
      if (!dialog || child.ancestors[child.ancestors.length - 1] !== dialog) continue;
      const offset = child.markup.offset(child.node);
      if (offset === undefined || findings.has(offset)) continue;
      const state = openFacts(dialog, entries, module, component);
      if (!state) continue;
      const facts = new Map([...fixed, ...state]);
      if (!possible(child.gates, module, facts)
        || ![...child.ancestors, child].every(entry => exposure(entry, module, facts))
        || !await emptyListbox(child, component, module, facts, sources)) continue;
      const prefix = source.slice(0, offset);
      findings.set(offset, {
        rule: "requireOpenListboxOptions",
        message: "Open dialog can contain a listbox with no options after filtering. Provide an option or hide the listbox when there are no results.",
        offset, line: prefix.split("\n").length - 1, column: offset - prefix.lastIndexOf("\n") - 1,
      });
    }
  }
  return [...findings.values()];
}
