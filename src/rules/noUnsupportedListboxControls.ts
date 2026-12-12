import type { Binding, NodePath } from "@babel/traverse";
import * as t from "@babel/types";
import { isKnownNativeTag, owns } from "../element-evidence";
import type { LintResult, Rule } from "../linter";
import type { ElementNode } from "../simpleHtmlParser";
import { embeddedStylesheets } from "../stylesheet-sources";
import { explicitWidgetRole, htmlWidgetAttributes, isHtmlWidgetTarget, jsxWidgetAttributes, jsxWidgetTag } from "./aria-widget-evidence";
import { boundJsxValue, jsxRenderPath, stableJsxBinding } from "./combobox-jsx-evidence";
import { jsxParentPaths } from "./jsx-aria-parent-render";
import { listboxPathMayBeInactive } from "./listbox-element-evidence";
import { occurrenceKey, pageElementIndex } from "./page-element-utils";
import { isCompletePage, isUnconditional, sourceForFact } from "./page-utils";
import { createStylesheetVisibility } from "./stylesheet-visibility";
import type { StyledElement } from "./stylesheet-visibility";
import { getJsxAttribute } from "./utils";

const ruleName = "noUnsupportedListboxControls";
const message = "Listbox contains an independent button or link. Move the control outside the listbox.";
const unresolved = /[&{}]|<%/;
type Id = string | Binding;
type RenderPath = NonNullable<ReturnType<typeof jsxRenderPath>>;
type Element = StyledElement & {
  location: Pick<LintResult, "line" | "column" | "offset" | "filePath" | "pageComponentPath" | "pageCompositionPath">;
  idBinding?: Binding;
  controlsBinding?: Binding;
  expandedBinding?: Binding;
  render?: RenderPath;
};
type Placement = { path: Element[] };

function explicitRoleIsUnknown(attrs: StyledElement["attrs"]): boolean {
  return owns(attrs, "role") && (attrs.role === undefined || unresolved.test(String(attrs.role)));
}

function isListbox({ tag, attrs }: StyledElement): boolean {
  return tag !== "select" && explicitWidgetRole(attrs) === "listbox";
}

function isIndependentControl({ tag, attrs }: StyledElement): boolean {
  if (owns(attrs, "*") || owns(attrs, "is") || explicitRoleIsUnknown(attrs)) return false;
  const role = explicitWidgetRole(attrs);
  if (role) return role === "button" || role === "link";
  return tag === "button" || (tag === "a" && typeof attrs.href === "string" && !unresolved.test(attrs.href));
}

function containingListbox(ancestors: Element[]): Element | undefined {
  for (const element of ancestors) {
    const { tag, attrs } = element;
    if (!isKnownNativeTag(tag) || owns(attrs, "*") || owns(attrs, "is") || explicitRoleIsUnknown(attrs)
      || tag === "option" || explicitWidgetRole(attrs) === "option") return;
    if (isListbox(element)) return element;
  }
}

function tokens(value: StyledElement["attrs"][string]): string[] {
  return typeof value === "string" && !unresolved.test(value) ? value.trim().split(/[\t\n\f\r ]+/).filter(Boolean) : [];
}

function mayBeOwnedElsewhere(path: Element[], box: Element, owners: Placement[]): boolean {
  return path.slice(0, path.indexOf(box)).some(element => {
    const id = element.attrs.id;
    if (!owns(element.attrs, "id") || id === null || id === "") return false;
    return owners.some(({ path: ownerPath }) => {
      const owner = ownerPath[0];
      if (owner === element || ownerPath.includes(box)) return false;
      const reference = owner.attrs["aria-owns"];
      if (reference === null || reference === false || reference === "") return false;
      return reference === undefined || unresolved.test(String(reference))
        || (id === undefined || unresolved.test(String(id)) ? tokens(reference).length > 0 : tokens(reference).includes(String(id)));
    });
  });
}

function canOpenBox(controller: Element, box: Element): boolean {
  if (controller.render && box.render
    && ![...controller.render.gates].every(([gate, value]) => box.render?.gates.get(gate) === value)) return false;
  const flag = controller.expandedBinding;
  return (flag && box.render?.state.get(flag) === true)
    || controller.attrs["aria-expanded"] === true || controller.attrs["aria-expanded"] === "true";
}

function collect(placements: Placement[], hidden: ReturnType<typeof createStylesheetVisibility>): LintResult[] {
  const exposed = ({ path }: Placement) => !path.some(listboxPathMayBeInactive) && !hidden(path);
  const owners: Placement[] = [];
  const controls: Placement[] = [];
  const controllers = new Map<Id, Element[]>();
  for (const placement of placements) {
    const element = placement.path[0];
    const role = explicitWidgetRole(element.attrs);
    if (owns(element.attrs, "aria-owns") && exposed(placement)) owners.push(placement);
    if (isIndependentControl(element)) controls.push(placement);
    if (role !== "combobox" && role !== "button" && (element.tag !== "button" || owns(element.attrs, "role"))) continue;
    const ids: Id[] = element.controlsBinding ? [element.controlsBinding] : tokens(element.attrs["aria-controls"]);
    for (const id of ids) {
      const entries = controllers.get(id) ?? [];
      if (exposed(placement)) entries.push(element);
      controllers.set(id, entries);
    }
  }

  const findings = new Map<Element, LintResult>();
  for (const control of controls) {
    const box = containingListbox(control.path.slice(1));
    if (!box || findings.has(box) || !exposed(control)) continue;
    const literalId = box.attrs.id;
    const id = box.idBinding ?? (typeof literalId === "string" && tokens(literalId)[0] === literalId ? literalId : undefined);
    const linked = id && controllers.get(id);
    if (linked && !linked.some(controller => canOpenBox(controller, box))) continue;
    if (mayBeOwnedElsewhere(control.path, box, owners)) continue;
    findings.set(box, { rule: ruleName, message, ...box.location });
  }
  return [...findings.values()];
}

export default function noUnsupportedListboxControls(stylesheets: readonly string[] = []): Rule {
  let html: LintResult[] = [];
  const jsx = new Map<t.Node, Placement[]>();
  const authored = new Map<t.JSXElement, Element>();
  return {
    name: ruleName,
    setHtmlContext({ root, content, filePath }) {
      html = [];
      if (!root || !/\blistbox\b/i.test(content)) return;
      const vue = /\.vue$/i.test(filePath ?? "");
      const placements: Placement[] = [];
      function visit(node: ElementNode, ancestors: Element[]) {
        if (node !== root && !isHtmlWidgetTarget(node, vue ? content : undefined)) return;
        const element = {
          tag: node.tagName,
          attrs: htmlWidgetAttributes(node, vue),
          location: { line: 0, column: 0, offset: node.startIndex },
        };
        if (listboxPathMayBeInactive(element)) return;
        const path = [element, ...ancestors];
        placements.push({ path });
        for (const child of node.children) if (child.type === "element") visit(child, path);
      }
      visit(root, []);
      html = collect(placements, createStylesheetVisibility(vue ? stylesheets : [...stylesheets, ...embeddedStylesheets(root)]));
    },
    enterJsx(path) {
      const { openingElement: opening } = path.node;
      if (!t.isJSXIdentifier(opening.name) || (!["button", "a"].includes(opening.name.name)
        && !opening.attributes.some(attr => t.isJSXAttribute(attr) && t.isJSXIdentifier(attr.name)
          && ["role", "aria-controls", "aria-owns"].includes(attr.name.name)))) return [];
      function element(elementPath: NodePath<t.JSXElement>): Element {
        const node = elementPath.node;
        const previous = authored.get(node);
        if (previous) return previous;
        const { openingElement: opening } = node;
        const attrs = jsxWidgetAttributes(opening);
        if (owns(attrs, "classname")) attrs.class = attrs.classname;
        const loc = opening.loc?.start;
        const entry: Element = {
          tag: jsxWidgetTag(opening) ?? "",
          attrs,
          location: { line: loc ? loc.line - 1 : 0, column: loc?.column ?? 0, offset: opening.start ?? loc?.index },
        };
        if (isListbox(entry) || owns(attrs, "aria-controls")) {
          entry.render = jsxRenderPath(elementPath);
          for (const attr of ["id", "aria-controls", "aria-expanded"] as const) {
            if (!owns(attrs, attr) || attrs[attr] !== undefined || owns(attrs, "*")) continue;
            const raw = getJsxAttribute(opening, attr)?.value;
            const expression = t.isJSXExpressionContainer(raw) ? raw.expression : undefined;
            const value = boundJsxValue(expression, elementPath);
            if (t.isStringLiteral(value) || t.isBooleanLiteral(value)) attrs[attr] = value.value;
            else {
              const binding = stableJsxBinding(expression, elementPath);
              if (attr === "id") entry.idBinding = binding;
              if (attr === "aria-controls") entry.controlsBinding = binding;
              if (attr === "aria-expanded") entry.expandedBinding = binding;
            }
          }
        }
        authored.set(node, entry);
        return entry;
      }
      const node = element(path);
      if (!isIndependentControl(node) && !owns(node.attrs, "aria-controls") && !owns(node.attrs, "aria-owns")) return [];
      for (const { ancestors, root } of jsxParentPaths(path)) {
        const lineage = [node, ...ancestors.map(element)];
        if (!lineage.every(entry => entry.tag)) continue;
        const placements = jsx.get(root) ?? [];
        placements.push({ path: lineage });
        jsx.set(root, placements);
      }
      return [];
    },
    end() {
      if (!jsx.size) return html;
      const hidden = createStylesheetVisibility(stylesheets);
      return [...html, ...[...jsx.values()].flatMap(placements => collect(placements, hidden))];
    },
    analyzePage(context) {
      if (!isCompletePage(context)) return [];
      const index = pageElementIndex(context);
      const elements = new Map<string, Element>();
      for (const [key, { element, node, attrs }] of index) {
        const location = sourceForFact(element, context);
        if (location && element.ancestryKnown && isUnconditional(element) && isKnownNativeTag(node.tagName)) {
          elements.set(key, { tag: node.tagName, attrs, location });
        }
      }
      const placements: Placement[] = [];
      for (const [key, { element }] of index) {
        const target = elements.get(key);
        if (!target || (!isIndependentControl(target) && !owns(target.attrs, "aria-controls") && !owns(target.attrs, "aria-owns"))) continue;
        const path = [target];
        for (const ancestor of [...element.ancestors].reverse()) {
          const parent = elements.get(occurrenceKey(ancestor.renderNodeId, ancestor.compositionPath));
          if (!parent) break;
          path.push(parent);
        }
        if (path.length === element.ancestors.length + 1) placements.push({ path });
      }
      return placements.length
        ? collect(placements, createStylesheetVisibility(stylesheets)).map(finding => ({ ...finding, pageEditSafe: false }))
        : [];
    },
  };
}
