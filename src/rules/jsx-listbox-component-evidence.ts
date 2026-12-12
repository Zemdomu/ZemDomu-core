import { parse } from "@babel/parser";
import traverse from "@babel/traverse";
import type { Binding, NodePath } from "@babel/traverse";
import * as t from "@babel/types";
import fs from "node:fs/promises";
import path from "node:path";
import { ComponentPathResolver } from "../component-path-resolver";
import type { LintResult } from "../linter";
import { explicitWidgetRole, jsxWidgetAttributes, jsxWidgetTag } from "./aria-widget-evidence";
import { jsxRenderPath } from "./combobox-jsx-evidence";
import {
  bindingOf, canUseEmptyArray, componentParameters, localFunction, reactImport, singleReturn, stableValue,
} from "./jsx-listbox-empty-source";
import type { ComponentParameter, ExpressionAt, RenderFunctionPath } from "./jsx-listbox-empty-source";
import { focusCanOpenListbox, uncertainProps } from "./jsx-listbox-focus-evidence";
import { getJsxAttribute } from "./utils";

type Props = ReadonlyMap<Binding, ComponentParameter>;
type IdPattern = { pieces: string[]; props: string[] };
type Control = { kind: "control"; id: IdPattern; expanded: string; forwardsRef: boolean };
type Popup = { kind: "popup"; id: IdPattern; options: string };
type Component = Control | Popup;

function propertyName(node: t.Node): string | undefined {
  return t.isIdentifier(node) ? node.name : t.isStringLiteral(node) ? node.value : undefined;
}

function attributeValue(node: t.JSXElement, name: string, scope: ExpressionAt["scope"]): ExpressionAt {
  const attr = getJsxAttribute(node.openingElement, name);
  const value = attr?.value;
  return { node: t.isJSXExpressionContainer(value) ? value.expression : value ?? (attr ? t.booleanLiteral(true) : undefined), scope };
}

function componentProps(node: t.JSXElement, scope: ExpressionAt["scope"]): Map<string, ExpressionAt> | undefined {
  const result = new Map<string, ExpressionAt>();
  for (const attr of node.openingElement.attributes) {
    if (t.isJSXSpreadAttribute(attr)) {
      const { node, scope: origin } = stableValue({ node: attr.argument, scope });
      if (!t.isObjectExpression(node)) return;
      for (const field of node.properties) {
        const key = t.isObjectProperty(field) && !field.computed ? propertyName(field.key) : undefined;
        if (!key || !t.isObjectProperty(field)) return;
        result.set(key, { node: field.value, scope: origin });
      }
    } else {
      if (!t.isJSXIdentifier(attr.name)) return;
      result.set(attr.name.name, attributeValue(node, attr.name.name, scope));
    }
  }
  return result;
}

function idPattern(value: ExpressionAt, params: Props): IdPattern | undefined {
  const direct = bindingOf(value);
  if (direct && params.has(direct)) return { pieces: ["", ""], props: [params.get(direct)!.name] };
  const resolved = stableValue(value);
  if (t.isStringLiteral(resolved.node) && /^[^\s&{}<>]+$/.test(resolved.node.value)) {
    return { pieces: [resolved.node.value], props: [] };
  }
  if (!t.isTemplateLiteral(resolved.node)) return;
  const pieces = resolved.node.quasis.map(piece => piece.value.cooked);
  if (pieces.some(piece => piece == null || /[\s&{}<>]/.test(piece))) return;
  const props: string[] = [];
  for (const node of resolved.node.expressions) {
    const binding = bindingOf({ node, scope: resolved.scope });
    const prop = binding && params.get(binding);
    if (!prop) return;
    props.push(prop.name);
  }
  return { pieces: pieces as string[], props };
}

function isLengthZero(test: t.Node, collection: Binding, scope: ExpressionAt["scope"]): boolean {
  if (!t.isBinaryExpression(test, { operator: "===" }) || !t.isNumericLiteral(test.right, { value: 0 })
    || !t.isMemberExpression(test.left) || test.left.computed || !t.isIdentifier(test.left.property, { name: "length" })) return false;
  return bindingOf({ node: test.left.object, scope }) === collection;
}

function noOptionMarkup(node: t.Node, scope: ExpressionAt["scope"]): boolean {
  if (t.isJSXElement(node)) {
    const tag = jsxWidgetTag(node.openingElement);
    const attrs = jsxWidgetAttributes(node.openingElement);
    return !!tag && tag !== "option" && !("*" in attrs) && !("aria-owns" in attrs) && !("is" in attrs)
      && !("dangerouslysetinnerhtml" in attrs) && !("children" in attrs)
      && (!("role" in attrs) || (typeof attrs.role === "string" && explicitWidgetRole(attrs) !== "option"))
      && node.children.every(child => noOptionMarkup(child, scope));
  }
  if (t.isJSXFragment(node)) return node.children.every(child => noOptionMarkup(child, scope));
  if (t.isJSXExpressionContainer(node)) return noOptionMarkup(node.expression, scope);
  if (t.isCallExpression(node) && t.isStringLiteral(node.arguments[0])) {
    const binding = bindingOf({ node: node.callee, scope })?.path;
    return !!binding?.isImportSpecifier() && t.isIdentifier(binding.node.imported, { name: "__" })
      && binding.parentPath.isImportDeclaration() && binding.parentPath.node.source.value === "@wordpress/i18n";
  }
  return t.isJSXText(node) || t.isJSXEmptyExpression(node) || t.isStringLiteral(node)
    || t.isNumericLiteral(node) || t.isBooleanLiteral(node) || t.isNullLiteral(node);
}

function collectionMap(node: t.Node, scope: ExpressionAt["scope"]): Binding | undefined {
  if (t.isJSXExpressionContainer(node) && t.isCallExpression(node.expression)
    && t.isMemberExpression(node.expression.callee) && !node.expression.callee.computed
    && t.isIdentifier(node.expression.callee.property, { name: "map" })) {
    return bindingOf({ node: node.expression.callee.object, scope });
  }
}

function forwardedPropsRest(argument: t.Node, fn: RenderFunctionPath, scope: ExpressionAt["scope"]): boolean {
  const first = fn.node.params[0];
  const binding = bindingOf({ node: argument, scope });
  if (!binding?.constant) return false;
  const isRestOf = (pattern: t.Node) => t.isObjectPattern(pattern) && pattern.properties.some(prop =>
    t.isRestElement(prop) && bindingOf({ node: prop.argument, scope: fn.scope }) === binding);
  if (isRestOf(first)) return true;
  return t.isIdentifier(first) && binding.path.isVariableDeclarator() && isRestOf(binding.path.node.id)
    && bindingOf({ node: binding.path.node.init, scope: binding.path.scope }) === fn.scope.getBinding(first.name);
}

function inspectComponent(fn: RenderFunctionPath, forwarded: boolean): Component | undefined {
  const params = componentParameters(fn);
  const output = singleReturn(fn);
  if (!output || !t.isJSXElement(output.node)) return;
  const { node, scope } = output;
  const tag = jsxWidgetTag(node.openingElement);
  // The intrinsic role must be explicit and follow any props spread.
  const attrs = node.openingElement.attributes;
  const roleAttribute = getJsxAttribute(node.openingElement, "role");
  if (!tag || !roleAttribute || attrs.slice(attrs.indexOf(roleAttribute) + 1).some(attribute => t.isJSXSpreadAttribute(attribute))) return;
  const roleValue = attributeValue(node, "role", scope).node;
  const explicitRole = t.isStringLiteral(roleValue) ? roleValue.value : undefined;
  if (attrs.some(attr => t.isJSXAttribute(attr) && t.isJSXIdentifier(attr.name) && uncertainProps.has(attr.name.name))) return;
  if (explicitRole === "combobox" && tag === "input") {
    const lastSpread = attrs.reduce((last, attribute, index) => t.isJSXSpreadAttribute(attribute) ? index : last, -1);
    if (["aria-expanded", "aria-controls"].some(name => {
      const attribute = getJsxAttribute(node.openingElement, name);
      return !attribute || attrs.indexOf(attribute) <= lastSpread;
    })) return;
    const expanded = bindingOf(attributeValue(node, "aria-expanded", scope));
    const prop = expanded && params.get(expanded);
    let controls = attributeValue(node, "aria-controls", scope);
    if (t.isConditionalExpression(controls.node) && expanded
      && bindingOf({ node: controls.node.test, scope }) === expanded) controls = { node: controls.node.consequent, scope };
    const id = idPattern(controls, params);
    const ref = bindingOf(attributeValue(node, "ref", scope));
    const refAttr = getJsxAttribute(node.openingElement, "ref");
    if (prop && id) return { kind: "control", id, expanded: prop.name,
      forwardsRef: forwarded && !!ref && !!refAttr && ref === bindingOf({ node: fn.node.params[1], scope: fn.scope })
        && attrs.slice(attrs.indexOf(refAttr) + 1).every(attr => !t.isJSXSpreadAttribute(attr) || forwardedPropsRest(attr.argument, fn, scope)) };
  }
  if (explicitRole !== "listbox" || tag === "select" || attrs.some(attr => t.isJSXSpreadAttribute(attr))) return;
  const id = idPattern(attributeValue(node, "id", scope), params);
  for (const child of node.children) {
    const collection = collectionMap(child, scope);
    const prop = collection && params.get(collection);
    if (!id || !collection || !prop) continue;
    const onlyThisCollection = node.children.every(entry => {
      if (collectionMap(entry, scope) === collection) return true;
      if (t.isJSXExpressionContainer(entry) && t.isLogicalExpression(entry.expression, { operator: "&&" })
        && isLengthZero(entry.expression.left, collection, scope)) return noOptionMarkup(entry.expression.right, scope);
      return noOptionMarkup(entry, scope);
    });
    if (onlyThisCollection) return { kind: "popup", id, options: prop.name };
  }
}

function inspectDefinition(value: ExpressionAt): Component | undefined {
  const fn = localFunction(value);
  if (fn) return inspectComponent(fn, false);
  const resolved = stableValue(value);
  if (!t.isCallExpression(resolved.node) || resolved.node.arguments.length !== 1
    || !reactImport({ node: resolved.node.callee, scope: resolved.scope }, "forwardRef")) return;
  const render = localFunction({ node: resolved.node.arguments[0], scope: resolved.scope });
  return render && inspectComponent(render, true);
}

function inspectExport(ast: t.File, name: string): Component | undefined {
  let contract: Component | undefined;
  traverse(ast, {
    Program(program) {
      const { scope } = program;
      for (const statement of program.get("body")) {
        if (statement.isExportDefaultDeclaration() && name === "default") {
          const value = statement.get("declaration");
          contract = value.isFunctionDeclaration() ? inspectComponent(value, false) : inspectDefinition({ node: value.node, scope });
          break;
        }
        if (!statement.isExportNamedDeclaration() || name === "default" || statement.node.source) continue;
        const value = statement.get("declaration");
        if (value.isFunctionDeclaration() && value.node.id?.name === name) {
          contract = inspectComponent(value, false);
          break;
        }
        const alias = statement.node.specifiers.find(specifier => t.isExportSpecifier(specifier)
          && propertyName(specifier.exported) === name);
        if ((value.isVariableDeclaration() && value.node.declarations.some(decl => t.isIdentifier(decl.id, { name })))
          || t.isExportSpecifier(alias)) {
          contract = inspectDefinition({ node: t.isExportSpecifier(alias) ? alias.local : t.identifier(name), scope });
          break;
        }
      }
      program.stop();
    },
  });
  return contract;
}

function sameId(left: IdPattern, leftProps: Map<string, ExpressionAt>, right: IdPattern, rightProps: Map<string, ExpressionAt>): boolean {
  return left.pieces.length === right.pieces.length && left.props.length === right.props.length
    && left.pieces.every((part, index) => part === right.pieces[index])
    && left.props.every((prop, index) => {
      const a = leftProps.get(prop), b = rightProps.get(right.props[index]);
      if (!a || !b) return false;
      const first = stableValue(a), second = stableValue(b);
      const binding = bindingOf(a);
      return (!!binding?.constant && binding === bindingOf(b)) || (t.isStringLiteral(first.node) && t.isStringLiteral(second.node)
        && first.node.value === second.node.value);
    });
}

// Follow arrays returned by local render helpers only when we can see a
// non-deleting insertion and the array has no other use before it is returned.
function returnedInsertions(value: ExpressionAt): ExpressionAt[] {
  const binding = bindingOf(value);
  if (!binding?.constant || !binding.path.isVariableDeclarator() || binding.referencePaths.length !== 2) return [];
  const result = binding.referencePaths.find(ref => ref.node === value.node && ref.parentPath?.isReturnStatement());
  const other = binding.referencePaths.find(ref => ref !== result);
  const property = other?.parentPath;
  const call = property?.parentPath;
  if (!result || !other || !property?.isMemberExpression() || property.node.computed || property.node.object !== other.node
    || !t.isIdentifier(property.node.property, { name: "splice" }) || !call?.isCallExpression() || call.node.callee !== property.node
    || !call.parentPath?.isExpressionStatement() || call.parentPath.parentPath !== result.parentPath?.parentPath
    || (call.node.start ?? -1) <= (binding.path.node.start ?? -1) || (call.node.start ?? -1) >= (result.node.start ?? -1)
    || !t.isNumericLiteral(call.node.arguments[1], { value: 0 })) return [];
  const init = binding.path.node.init;
  if (!t.isArrayExpression(init) && !(t.isCallExpression(init) && t.isMemberExpression(init.callee)
    && !init.callee.computed && t.isIdentifier(init.callee.property, { name: "map" }))) return [];
  return call.node.arguments.slice(2).map(node => ({ node, scope: call.scope }));
}

function childInvocations(root: ExpressionAt): Array<{ name: ExpressionAt; props: Map<string, ExpressionAt> }> {
  const result: Array<{ name: ExpressionAt; props: Map<string, ExpressionAt> }> = [];
  const visited = new Set<t.Node>();
  function walk({ node, scope }: ExpressionAt) {
    if (!node || visited.has(node)) return;
    visited.add(node);
    if (t.isJSXElement(node) || t.isJSXFragment(node)) {
      if (t.isJSXElement(node)) {
        const tag = node.openingElement.name;
        if (t.isJSXIdentifier(tag) && /^[A-Z]/.test(tag.name)) {
          const props = componentProps(node, scope);
          const name = { node: t.identifier(tag.name), scope };
          if (props) result.push({ name, props });
          const wrapper = localFunction(name);
          const rendered = wrapper && singleReturn(wrapper);
          if (rendered?.node && noOptionMarkup(rendered.node, rendered.scope)) return;
        } else if (mayBeHidden(node) || (node !== root.node
          && node.openingElement.attributes.some(attr => t.isJSXSpreadAttribute(attr)))) return;
      }
      for (const child of node.children) walk({ node: child, scope });
    } else if (t.isJSXExpressionContainer(node)) {
      walk({ node: node.expression, scope });
    } else if (t.isCallExpression(node) && node.arguments.length === 0) {
      const helper = localFunction({ node: node.callee, scope });
      const value = helper && singleReturn(helper);
      if (value) {
        walk(value);
        for (const child of returnedInsertions(value)) walk(child);
      }
    }
  }
  walk(root);
  return result;
}

function mayBeHidden(node: t.JSXElement): boolean {
  const tag = jsxWidgetTag(node.openingElement);
  if (!tag || ["template", "noscript", "slot", "select"].includes(tag)) return true;
  if (tag === "dialog" || tag === "details") {
    const open = getJsxAttribute(node.openingElement, "open");
    if (!open || (open.value != null && !(t.isJSXExpressionContainer(open.value)
      && t.isBooleanLiteral(open.value.expression, { value: true })))) return true;
  }
  return node.openingElement.attributes.some(attr => t.isJSXAttribute(attr)
    && t.isJSXIdentifier(attr.name) && uncertainProps.has(attr.name.name));
}

export async function inspectImportedOpenListboxes(
  ast: t.File, filePath: string, rootDir: string,
): Promise<LintResult[]> {
  const popups: NodePath<t.JSXElement>[] = [];
  traverse(ast, {
    JSXElement(path) {
      if (t.isJSXIdentifier(path.node.openingElement.name) && /^[A-Z]/.test(path.node.openingElement.name.name)
        && path.parentPath.isLogicalExpression({ operator: "&&" }) && path.key === "right") popups.push(path);
    },
  });
  if (!popups.length) return [];
  const realRoot = await fs.realpath(rootDir).catch(() => "");
  if (!realRoot) return [];
  const resolver = new ComponentPathResolver(rootDir);
  const cache = new Map<string, Component | undefined>();
  async function resolve(value: ExpressionAt): Promise<Component | undefined> {
    const binding = bindingOf(value)?.path;
    if (!binding?.isImportDefaultSpecifier() && !binding?.isImportSpecifier()) return inspectDefinition(value);
    const declaration = binding.parentPath;
    if (!declaration.isImportDeclaration()) return;
    const origin = declaration.node.source.value;
    if (!origin.startsWith(".")) return;
    const name = binding.isImportDefaultSpecifier() ? "default" : propertyName(binding.node.imported);
    if (!name) return;
    const key = JSON.stringify([origin, name]);
    if (cache.has(key)) return cache.get(key);
    let contract: Component | undefined;
    try {
      const resolved = await resolver.resolve(origin, filePath);
      if (resolved) {
        const target = await fs.realpath(resolved);
        const relative = path.relative(realRoot, target);
        if (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative)
          && !relative.split(path.sep).includes("node_modules") && /\.[jt]sx?$/.test(target)) {
          const source = await fs.readFile(target, "utf8");
          if (/\b(?:combobox|listbox)\b/.test(source)) contract = inspectExport(parse(source, {
            sourceType: "module", plugins: ["typescript", "jsx"],
          }), name);
        }
      }
    } catch { /* Leave unresolved or unsupported components unknown. */ }
    cache.set(key, contract);
    return contract;
  }
  const findings: LintResult[] = [];
  for (const popup of popups) {
    const owner = popup.getFunctionParent();
    const render = jsxRenderPath(popup);
    const root = render?.root;
    if (!owner || (!owner.isFunctionDeclaration() && !owner.isFunctionExpression() && !owner.isArrowFunctionExpression())
      || !render || render.gates.size !== 1 || !root?.isJSXElement() || !jsxWidgetTag(root.node.openingElement)) continue;
    if (popup.findParent(parent => parent.isJSXElement() && (mayBeHidden(parent.node)
      || (parent !== root && parent.node.openingElement.attributes.some(attr => t.isJSXSpreadAttribute(attr)))))) continue;
    const params = componentParameters(owner);
    const props = componentProps(popup.node, popup.scope);
    if (!props || [...uncertainProps].some(name => props.has(name))) continue;
    const tag = popup.node.openingElement.name;
    if (!t.isJSXIdentifier(tag)) continue;
    const box = await resolve({ node: t.identifier(tag.name), scope: popup.scope });
    if (box?.kind !== "popup") continue;
    const collection = props.get(box.options);
    if (!collection || !canUseEmptyArray(collection, params)) continue;
    for (const child of childInvocations({ node: root.node, scope: root.scope })) {
      const control = await resolve(child.name);
      if (control?.kind !== "control" || [...uncertainProps].some(name => child.props.has(name))
        || !sameId(control.id, child.props, box.id, props)) continue;
      const disabled = child.props.get("disabled");
      if (disabled) {
        const binding = bindingOf(disabled);
        if (!t.isBooleanLiteral(stableValue(disabled).node, { value: false })
          && !(binding && t.isBooleanLiteral(params.get(binding)?.fallback, { value: false }))) continue;
      }
      const expanded = child.props.get(control.expanded);
      const state = expanded && bindingOf(expanded);
      const ref = child.props.get("ref");
      if (!state || render.state.get(state) !== true) continue;
      const opens = focusCanOpenListbox(root, state, control.forwardsRef && ref ? bindingOf(ref) : undefined, params);
      if (!opens) continue;
      const location = popup.node.openingElement.loc?.start;
      if (location) findings.push({
        rule: "requireOpenListboxOptions",
        message: opens.flag ? `Listbox can open with no options when "${opens.flag}" is enabled. Close the popup for an empty result or provide an option.`
          : "Listbox can open on focus with no options. Close the popup for an empty result or provide an option.",
        offset: popup.node.openingElement.start ?? undefined,
        line: location.line - 1, column: location.column,
      });
      break;
    }
  }
  return findings;
}
