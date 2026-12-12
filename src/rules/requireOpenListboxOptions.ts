import type { Binding, NodePath } from "@babel/traverse";
import * as t from "@babel/types";
import { isKnownNativeTag, owns } from "../element-evidence";
import type { SourceAttributes } from "../element-evidence";
import type { LintResult, PageRuleContext, Rule } from "../linter";
import type { ElementNode, Node } from "../simpleHtmlParser";
import { embeddedStylesheets } from "../stylesheet-sources";
import { explicitWidgetRole, htmlWidgetAttributes, isHtmlWidgetTarget, jsxWidgetAttributes, jsxWidgetTag } from "./aria-widget-evidence";
import { boundJsxValue, jsxRenderPath, stableJsxBinding } from "./combobox-jsx-evidence";
import { occurrenceKey, pageElementIndex } from "./page-element-utils";
import { inactiveListboxContainers as inactiveContainers, listboxPathMayBeInactive } from "./listbox-element-evidence";
import type { PageElementEvidence } from "./page-element-utils";
import { isCompletePage, isUnconditional, sourceForFact } from "./page-utils";
import { createStylesheetVisibility } from "./stylesheet-visibility";
import type { StyledElement } from "./stylesheet-visibility";
import { getJsxAttribute } from "./utils";

const ruleName = "requireOpenListboxOptions";
const message = "Open listbox has no options. Provide an option or close the popup when there are no results.";
const dialogMessage = "Open dialog contains a listbox with no options. Provide an option or hide the listbox when there are no results.";
type Id = string | Binding;
type RenderPath = NonNullable<ReturnType<typeof jsxRenderPath>>;

function isTrue(value: SourceAttributes[string]): boolean {
  return value === true || value === "true";
}

function idToken(value: SourceAttributes[string]): string | undefined {
  if (typeof value === "string" && /^[^\s&{}<>]+$/.test(value)) return value;
}

function isController({ tag, attrs }: StyledElement): boolean {
  if (owns(attrs, "is") || owns(attrs, "*")) return false;
  const role = explicitWidgetRole(attrs);
  return role === "combobox" || role === "button" || (tag === "button" && !owns(attrs, "role"));
}

function mayBeBusy(attrs: SourceAttributes): boolean {
  const value = attrs["aria-busy"];
  return owns(attrs, "aria-busy") && value !== null && value !== false && value !== "false";
}

function controlledId(attrs: SourceAttributes): string | undefined {
  const value = attrs["aria-controls"];
  return typeof value === "string" ? idToken(value.trim()) : undefined;
}

// The caller must also prove the path is exposed. An ordinary element with a
// dialog role has no browser-managed closed state like a native <dialog>.
function isDialog({ tag, attrs }: StyledElement): boolean {
  const role = explicitWidgetRole(attrs);
  return role === "dialog" || role === "alertdialog" || (tag === "dialog" && !owns(attrs, "is") && !owns(attrs, "role"));
}

function maySupplyOptions(attrs: SourceAttributes): boolean {
  return owns(attrs, "*") || owns(attrs, "is") || owns(attrs, "v-html") || owns(attrs, "inner-html")
    || owns(attrs, "dangerouslysetinnerhtml") || owns(attrs, "children") || mayBeBusy(attrs)
    || (owns(attrs, "aria-owns") && attrs["aria-owns"] !== null && attrs["aria-owns"] !== "")
    || (owns(attrs, "role") && (attrs.role === undefined || /\{\{|<%/.test(String(attrs.role))))
    || explicitWidgetRole(attrs) === "option";
}

function htmlMayContainOptions(node: ElementNode, vueSource: string | undefined): boolean {
  return node.children.some((child: Node) => {
    if (child.type === "text") return vueSource === undefined && /\{\{|<%/.test(child.text);
    if (child.type !== "element") return false;
    if (child.tagName === "option" || !isHtmlWidgetTarget(child, vueSource)) return true;
    return maySupplyOptions(htmlWidgetAttributes(child, vueSource !== undefined)) || htmlMayContainOptions(child, vueSource);
  });
}

function jsxMayContainOptions(node: t.Node): boolean {
  if (t.isJSXElement(node)) {
    const tag = jsxWidgetTag(node.openingElement);
    return !tag || tag === "option" || maySupplyOptions(jsxWidgetAttributes(node.openingElement))
      || node.children.some(jsxMayContainOptions);
  }
  if (t.isJSXFragment(node)) return node.children.some(jsxMayContainOptions);
  if (t.isJSXExpressionContainer(node)) return jsxMayContainOptions(node.expression);
  if (t.isConditionalExpression(node)) return jsxMayContainOptions(node.consequent) || jsxMayContainOptions(node.alternate);
  if (t.isLogicalExpression(node, { operator: "&&" })) return jsxMayContainOptions(node.right);
  return !t.isJSXText(node) && !t.isJSXEmptyExpression(node) && !t.isStringLiteral(node)
    && !t.isNumericLiteral(node) && !t.isBooleanLiteral(node) && !t.isNullLiteral(node) && !t.isTemplateLiteral(node);
}

function jsxStyledElement({ openingElement }: t.JSXElement): StyledElement | undefined {
  const tag = jsxWidgetTag(openingElement);
  if (!tag) return;
  const attrs = jsxWidgetAttributes(openingElement);
  if (owns(attrs, "classname")) attrs.class = attrs.classname;
  return { tag, attrs };
}

function jsxAttrValue(path: NodePath<t.JSXElement>, name: string) {
  const value = getJsxAttribute(path.node.openingElement, name)?.value;
  return t.isJSXExpressionContainer(value) ? value.expression : value;
}

function resolveJsxDialogOpen(path: NodePath<t.JSXElement>, { tag, attrs }: StyledElement, render: RenderPath): void {
  if (tag !== "dialog" || !owns(attrs, "open") || attrs.open !== undefined) return;
  const expression = jsxAttrValue(path, "open") ?? undefined;
  const binding = stableJsxBinding(expression, path);
  if (t.isBooleanLiteral(boundJsxValue(expression, path), { value: true })
    || (binding && render.state.get(binding) === true)) attrs.open = true;
}

function jsxId(path: NodePath<t.JSXElement>, name: string, attrs: SourceAttributes): Id | undefined {
  const normalize = (value: string) => idToken(name === "aria-controls" ? value.trim() : value);
  const literal = typeof attrs[name] === "string" ? normalize(attrs[name]) : undefined;
  if (literal || attrs[name] !== undefined) return literal;
  const expression = jsxAttrValue(path, name);
  const value = boundJsxValue(expression ?? undefined, path);
  if (t.isStringLiteral(value)) return normalize(value.value);
  if (t.isNullLiteral(value) || t.isBooleanLiteral(value) || t.isNumericLiteral(value)) return;
  return stableJsxBinding(expression ?? undefined, path);
}

interface JsxController {
  id: Id;
  render: RenderPath;
  openState?: Binding;
}

interface JsxListbox {
  id?: Id;
  inDialog: boolean;
  render: RenderPath;
  result: LintResult;
}

interface JsxRoot {
  ids: Map<Id, number>;
  controllers: JsxController[];
  boxes: JsxListbox[];
}

function controllerIsOpen(controller: JsxController, popup: JsxListbox): boolean {
  return controller.id === popup.id
    && (!controller.openState || popup.render.state.get(controller.openState) === true)
    && [...controller.render.gates].every(([gate, value]) => popup.render.gates.get(gate) === value);
}

function report(inDialog: boolean, offset?: number): LintResult {
  return { rule: ruleName, message: inDialog ? dialogMessage : message, line: 0, column: 0, offset };
}

export default function requireOpenListboxOptions(stylesheets: readonly string[] = []): Rule {
  let htmlResults: LintResult[] = [];
  const jsxRoots = new Map<t.Node, JsxRoot>();
  let hiddenByCss: ReturnType<typeof createStylesheetVisibility> | undefined;
  function isExposed(path: StyledElement[], visibilityStyles = stylesheets): boolean {
    if (path.some(listboxPathMayBeInactive)) return false;
    const hidden = visibilityStyles === stylesheets ? (hiddenByCss ??= createStylesheetVisibility(stylesheets))
      : createStylesheetVisibility(visibilityStyles);
    return !hidden(path);
  }

  function analyzeHtml(root: ElementNode, content: string, filePath?: string): LintResult[] {
    if (!/listbox/i.test(content)) return [];
    const vueSource = /\.vue$/i.test(filePath ?? "") ? content : undefined;
    const embedded = vueSource === undefined ? embeddedStylesheets(root) : [];
    const applicable = embedded.length ? [...stylesheets, ...embedded] : stylesheets;
    const expanded = new Set<string>();
    const ids = new Map<string, number>();
    const boxes: Array<{ id?: string; inDialog: boolean; node: ElementNode }> = [];
    function visit(node: ElementNode, ancestors: StyledElement[]): void {
      if (inactiveContainers.has(node.tagName) || owns(node.attrs, "v-pre")
        || (node !== root && !isHtmlWidgetTarget(node, vueSource))) return;
      const element = { tag: node.tagName, attrs: htmlWidgetAttributes(node, vueSource !== undefined) };
      const path = [element, ...ancestors];
      const { attrs } = element;
      const id = idToken(attrs.id);
      if (id) ids.set(id, (ids.get(id) ?? 0) + 1);
      const target = controlledId(attrs);
      const openControl = target && isTrue(attrs["aria-expanded"]) && isController(element);
      const inDialog = ancestors.some(isDialog);
      const listbox = (id || inDialog) && explicitWidgetRole(attrs) === "listbox" && node.tagName !== "select";
      if ((openControl || listbox) && isExposed(path, applicable)) {
        if (openControl) expanded.add(target);
        if (listbox && !maySupplyOptions(attrs) && !htmlMayContainOptions(node, vueSource)) boxes.push({ id, inDialog, node });
      }
      for (const child of node.children) if (child.type === "element") visit(child, path);
    }
    visit(root, []);
    return boxes.filter(({ id, inDialog }) => inDialog || (id && expanded.has(id) && ids.get(id) === 1))
      .map(({ node, inDialog }) => report(inDialog, node.startIndex));
  }

  function analyzePage(context: PageRuleContext): LintResult[] {
    if (!isCompletePage(context)) return [];
    const index = pageElementIndex(context);
    const entries = [...index.values()];
    const ids = new Map<string, number>();
    const expanded = new Set<string>();
    const boxes: Array<{ evidence: PageElementEvidence; inDialog: boolean }> = [];
    let idsKnown = true;
    function exposedPath({ node, attrs, element }: PageElementEvidence): StyledElement[] | undefined {
      if (!element.ancestryKnown || !isUnconditional(element)) return;
      const path = [{ tag: node.tagName, attrs }];
      for (const key of [...element.ancestors].reverse()) {
        const ancestor = index.get(occurrenceKey(key.renderNodeId, key.compositionPath));
        if (!ancestor || !isUnconditional(ancestor.element)) return;
        path.push({ tag: ancestor.node.tagName, attrs: ancestor.attrs });
      }
      if (isExposed(path)) return path;
    }
    for (const evidence of entries) {
      const { node, attrs } = evidence;
      if (owns(attrs, "*") || owns(attrs, ":") || owns(attrs, "v-bind:")
        || (owns(attrs, "id") && attrs.id === undefined)) idsKnown = false;
      const id = idToken(attrs.id);
      if (id) ids.set(id, (ids.get(id) ?? 0) + 1);
      const target = controlledId(attrs);
      if (target && isTrue(attrs["aria-expanded"]) && isController({ tag: node.tagName, attrs })
        && exposedPath(evidence)) expanded.add(target);
      if (node.tagName !== "select" && explicitWidgetRole(attrs) === "listbox"
        && !node.hasUnresolvedContent && !maySupplyOptions(attrs)) {
        const path = exposedPath(evidence);
        const inDialog = !!path?.slice(1).some(isDialog);
        if (path && (id || inDialog)) boxes.push({ evidence, inDialog });
      }
    }
    return boxes.flatMap(({ evidence: { element, attrs }, inDialog }) => {
      const id = idToken(attrs.id);
      if (!inDialog && (!idsKnown || !id || !expanded.has(id) || ids.get(id) !== 1)) return [];
      const key = occurrenceKey(element.renderNodeId, element.compositionPath);
      const possibleOption = entries.some(({ element: descendant, node, attrs }) =>
        descendant.ancestors.some(ancestor => occurrenceKey(ancestor.renderNodeId, ancestor.compositionPath) === key)
        && (!descendant.ancestryKnown || node.hasUnresolvedContent || node.tagName === "option"
          || !isKnownNativeTag(node.tagName) || inactiveContainers.has(node.tagName) || maySupplyOptions(attrs)));
      const source = !possibleOption && sourceForFact(element, context);
      return source ? [{ ...report(inDialog), ...source, pageEditSafe: false }] : [];
    });
  }

  return {
    name: ruleName,
    setHtmlContext({ root, content, filePath }) {
      htmlResults = root ? analyzeHtml(root, content, filePath) : [];
    },
    enterJsx(path) {
      const { openingElement: opening } = path.node;
      if (!getJsxAttribute(opening, "id") && !getJsxAttribute(opening, "aria-controls") && !getJsxAttribute(opening, "role")) return [];
      const element = jsxStyledElement(path.node);
      const render = element && jsxRenderPath(path);
      if (!element || !render) return [];
      const { attrs } = element;
      const id = jsxId(path, "id", attrs);
      const control = isController(element) ? jsxId(path, "aria-controls", attrs) : undefined;
      const listbox = element.tag !== "select" && explicitWidgetRole(attrs) === "listbox";
      if (!id && !control && !listbox) return [];
      let root = jsxRoots.get(render.root.node);
      if (!root) {
        root = { ids: new Map(), controllers: [], boxes: [] };
        jsxRoots.set(render.root.node, root);
      }
      if (id) root.ids.set(id, (root.ids.get(id) ?? 0) + 1);
      if (!control && !listbox) return [];
      const ancestry = [element];
      for (let parent: NodePath | null = path.parentPath; parent; parent = parent.parentPath) {
        if (parent.isFunction()) break;
        if (!parent.isJSXElement()) continue;
        const ancestor = jsxStyledElement(parent.node);
        if (!ancestor) return [];
        resolveJsxDialogOpen(parent, ancestor, render);
        ancestry.push(ancestor);
      }
      if (!isExposed(ancestry)) return [];
      const inDialog = ancestry.slice(1).some(isDialog);
      if (control) {
        const expression = jsxAttrValue(path, "aria-expanded") ?? undefined;
        const value = boundJsxValue(expression, path);
        const state = stableJsxBinding(expression, path);
        if (isTrue(attrs["aria-expanded"]) || t.isBooleanLiteral(value, { value: true }) || t.isStringLiteral(value, { value: "true" })) {
          root.controllers.push({ id: control, render });
        } else if (state && !t.isBooleanLiteral(value) && !t.isStringLiteral(value) && !t.isNullLiteral(value)) {
          root.controllers.push({ id: control, render, openState: state });
        }
      }
      if (listbox && (id || inDialog) && !maySupplyOptions(attrs) && !path.node.children.some(jsxMayContainOptions)) {
        const result = report(inDialog, opening.start ?? opening.loc?.start.index ?? undefined);
        if (opening.loc) {
          result.line = opening.loc.start.line - 1;
          result.column = opening.loc.start.column;
        }
        root.boxes.push({ id, inDialog, render, result });
      }
      return [];
    },
    end() {
      return [...htmlResults, ...[...jsxRoots.values()].flatMap(root => root.boxes
        .filter(box => box.inDialog || (box.id && root.ids.get(box.id) === 1 && root.controllers.some(control => controllerIsOpen(control, box))))
        .map(box => box.result))];
    },
    analyzePage,
  };
}
