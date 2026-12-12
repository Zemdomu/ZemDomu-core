import type { NodePath } from "@babel/traverse";
import * as t from "@babel/types";
import { concealed, focusableControl, isKnownNativeTag, owns } from "../element-evidence";
import type { SourceAttributes } from "../element-evidence";
import type { LintResult, PageRuleContext, Rule } from "../linter";
import type { ElementNode } from "../simpleHtmlParser";
import { embeddedStylesheets } from "../stylesheet-sources";
import { explicitWidgetRole, htmlWidgetAttributes, isHtmlWidgetTarget, jsxWidgetAttributes, jsxWidgetTag } from "./aria-widget-evidence";
import { jsxParentPaths } from "./jsx-aria-parent-render";
import { nativeRolePolicy } from "./native-role";
import { occurrenceKey, pageElementIndex } from "./page-element-utils";
import type { PageElementEvidence } from "./page-element-utils";
import { isCompletePage, isUnconditional, sourceForFact } from "./page-utils";
import { createStylesheetVisibility } from "./stylesheet-visibility";
import type { StyledElement } from "./stylesheet-visibility";

const ruleName = "requireAriaParent";
const requiredParent = { tab: "tablist", option: "listbox" } as const;
type ChildRole = keyof typeof requiredParent;
type Verdict = "valid" | "invalid" | "unknown";

interface Position {
  // The target followed by its nearest-to-farthest DOM ancestors.
  path: StyledElement[];
  complete: boolean;
}

const transparentTags = new Set(["root", "html", "body", "div", "span"]);
const inactive = new Set(["iframe", "noscript", "script", "slot", "style", "template", "textarea", "title"]);
const unresolved = /[&{}]|<%/;

function childRole({ tag, attrs }: StyledElement): ChildRole | undefined {
  if (!isKnownNativeTag(tag) || tag === "option") return;
  const role = explicitWidgetRole(attrs);
  if (role === "tab" || role === "option") {
    const host = nativeRolePolicy(tag, attrs);
    if (!host || host.allowed.has(role)) return role;
  }
}

// null denotes a transparent element. Undefined means its semantics are unknown.
function contextRole({ tag, attrs }: StyledElement): string | null | undefined {
  if (owns(attrs, "*") || owns(attrs, "is") || tag !== "root" && !isKnownNativeTag(tag)) return;
  const explicit = explicitWidgetRole(attrs);
  if (explicit === "none" || explicit === "presentation") {
    if (focusableControl(tag, attrs) || owns(attrs, "tabindex")
      || Object.keys(attrs).some(key => key.startsWith("aria-"))) return;
    return null;
  }
  if (explicit) return explicit === "generic" ? null : explicit;
  if (owns(attrs, "role") && (attrs.role === undefined || unresolved.test(String(attrs.role)))) return;
  const native = nativeRolePolicy(tag, attrs)?.implicit;
  if (native) return native === "generic" ? null : native;
  if (transparentTags.has(tag)) return null;
}

function status(role: ChildRole, parents: StyledElement[], complete: boolean): Verdict {
  let allowedGroup = role === "option";
  for (const ancestor of parents) {
    const parent = contextRole(ancestor);
    if (parent === undefined) return "unknown";
    if (parent === null) continue;
    if (parent === requiredParent[role]) return "valid";
    if (parent === "group" && allowedGroup) {
      allowedGroup = false;
      continue;
    }
    return "invalid";
  }
  return complete ? "invalid" : "unknown";
}

function hiddenOrUnknown({ tag, attrs }: StyledElement): boolean {
  return !tag || inactive.has(tag) || concealed(attrs) || owns(attrs, "v-pre")
    || (owns(attrs, "v-show") && attrs["v-show"] !== "true")
    || (String(attrs["aria-hidden"]).toLowerCase() === "true")
    || (owns(attrs, "popover") && attrs.popover != null)
    || /(?:^|;)\s*content-visibility\s*:\s*hidden\b/i.test(String(attrs.style ?? ""))
    || ((tag === "dialog" || tag === "details") && (attrs.open == null || attrs.open === false));
}

function mayHaveOwner(role: ChildRole, target: Position, owners: Position[]): boolean {
  for (const [index, element] of target.path.entries()) {
    if (!owns(element.attrs, "id") || element.attrs.id === "" || element.attrs.id === null) continue;
    const id = element.attrs.id;
    for (const owner of owners) {
      const owned = owner.path[0].attrs["aria-owns"];
      if (owner.path[0] === element || owned === null || owned === false || owned === "") continue;
      if (typeof owned === "string" && !unresolved.test(owned) && typeof id === "string" && !unresolved.test(id)
        && !owned.trim().split(/[\t\n\f\r ]+/).includes(id)) continue;
      // If the ID belongs to an ancestor, that ancestor remains between the
      // option or tab and its new owner.
      const parents = [...target.path.slice(1, index + 1), ...owner.path];
      if (status(role, parents, owner.complete) !== "invalid") return true;
    }
  }
  return false;
}

function invalidContext(role: ChildRole, position: Position, owners: Position[]): boolean {
  return status(role, position.path.slice(1), position.complete) === "invalid"
    && !mayHaveOwner(role, position, owners);
}

function report(role: ChildRole, offset?: number): LintResult {
  return {
    rule: ruleName, line: 0, column: 0, offset,
    message: `An element with role="${role}" needs a role="${requiredParent[role]}" owner in the accessibility tree.`,
  };
}

function jsxElement(path: NodePath<t.JSXElement>): StyledElement {
  const opening = path.node.openingElement;
  const attrs = jsxWidgetAttributes(opening);
  if (owns(attrs, "classname")) attrs.class = attrs.classname;
  return { tag: jsxWidgetTag(opening) ?? "", attrs };
}

export default function requireAriaParent(stylesheets: readonly string[] = []): Rule {
  let htmlResults: LintResult[] = [];
  const jsxCandidates: Array<{ role: ChildRole; finding: LintResult; positions: Position[] }> = [];
  const jsxOwners: Position[] = [];
  let hiddenByCss: ReturnType<typeof createStylesheetVisibility> | undefined;
  function exposed(position: Position, applyCss = hiddenByCss ??= createStylesheetVisibility(stylesheets)): boolean {
    return !position.path.some(hiddenOrUnknown) && !applyCss(position.path);
  }

  function analyzeHtml(root: ElementNode, content: string, filePath?: string): LintResult[] {
    if (!/\brole\b/i.test(content)) return [];
    const vue = /\.vue$/i.test(filePath ?? "");
    const css = createStylesheetVisibility(vue ? stylesheets : [...stylesheets, ...embeddedStylesheets(root)]);
    const owners: Position[] = [];
    const candidates: Array<{ role: ChildRole; position: Position; offset: number }> = [];
    function visit(node: ElementNode, ancestors: StyledElement[]): void {
      const native = node === root || isHtmlWidgetTarget(node, vue ? content : undefined);
      const element = { tag: native ? node.tagName : "", attrs: htmlWidgetAttributes(node, vue) };
      if (hiddenOrUnknown(element)) return;
      const path = [element, ...ancestors];
      const position = { path, complete: !vue };
      const role = childRole(element);
      if (role && exposed(position, css)) candidates.push({ role, position, offset: node.startIndex });
      if (owns(element.attrs, "aria-owns") && exposed(position, css)) owners.push(position);
      for (const child of node.children) if (child.type === "element") visit(child, path);
    }
    visit(root, []);
    return candidates.filter(({ role, position }) => invalidContext(role, position, owners))
      .map(({ role, offset }) => report(role, offset));
  }

  function analyzePage(context: PageRuleContext): LintResult[] {
    if (!isCompletePage(context)) return [];
    const index = pageElementIndex(context);
    const candidates: Array<{ role: ChildRole; position: Position; evidence: PageElementEvidence }> = [];
    const owners: Position[] = [];
    for (const evidence of index.values()) {
      const { element, node, attrs } = evidence;
      if (!element.ancestryKnown || !isUnconditional(element)) continue;
      const role = childRole({ tag: node.tagName, attrs });
      if (!role && !owns(attrs, "aria-owns")) continue;
      const ancestors = [...element.ancestors].reverse().map(ancestor =>
        index.get(occurrenceKey(ancestor.renderNodeId, ancestor.compositionPath)));
      if (ancestors.some(ancestor => !ancestor || !isUnconditional(ancestor.element))) continue;
      const path = [{ tag: node.tagName, attrs }, ...ancestors.flatMap(ancestor =>
        ancestor ? [{ tag: ancestor.node.tagName, attrs: ancestor.attrs }] : [])];
      const position = { path, complete: true };
      if (!exposed(position)) continue;
      if (role) candidates.push({ role, position, evidence });
      if (owns(attrs, "aria-owns")) owners.push(position);
    }
    return candidates.flatMap<LintResult>(({ role, position, evidence }) => {
      const source = sourceForFact(evidence.element, context);
      if (!source) return [];
      if (invalidContext(role, position, owners)) return [{ ...report(role), ...source, pageEditSafe: false }];
      return context.fileResults.get(source.filePath ?? "")?.some(result => result.rule === ruleName
        && result.line === source.line && result.column === source.column)
        ? [{ ...report(role), ...source, pageSuppression: true }] : [];
    });
  }

  return {
    name: ruleName,
    setHtmlContext({ root, content, filePath }) {
      htmlResults = root ? analyzeHtml(root, content, filePath) : [];
    },
    enterJsx(path) {
      const { openingElement: opening } = path.node;
      if (!opening.attributes.some(attr => t.isJSXAttribute(attr) && t.isJSXIdentifier(attr.name)
        && (attr.name.name === "role" || attr.name.name === "aria-owns"))) return [];
      const element = jsxElement(path);
      const role = childRole(element);
      if (!role && !owns(element.attrs, "aria-owns")) return [];
      const positions = jsxParentPaths(path).map(({ ancestors, complete }) => ({
        path: [element, ...ancestors.map(jsxElement)], complete,
      })).filter(position => exposed(position));
      if (role && positions.length) {
        const loc = opening.loc?.start;
        const finding = report(role, opening.start ?? loc?.index);
        jsxCandidates.push({
          role, positions,
          finding: { ...finding, line: loc ? loc.line - 1 : 0, column: loc?.column ?? 0 },
        });
      }
      if (owns(element.attrs, "aria-owns")) jsxOwners.push(...positions);
      return [];
    },
    end() {
      return [...htmlResults, ...jsxCandidates.flatMap(({ role, finding, positions }) =>
        positions.some(position => invalidContext(role, position, jsxOwners)) ? [finding] : [])];
    },
    analyzePage,
  };
}
