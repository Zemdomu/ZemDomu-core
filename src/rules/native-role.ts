import type { NodePath } from "@babel/traverse";
import * as t from "@babel/types";
import { jsxNativeAncestors, owns } from "../element-evidence";
import type { SourceAttributes } from "../element-evidence";
import type { Node } from "../simpleHtmlParser";

export interface NativeRolePolicy {
  implicit?: string;
  allowed: ReadonlySet<string>;
}

function policy(implicit?: string, overrides = ""): NativeRolePolicy {
  return { implicit, allowed: new Set([...(implicit ? [implicit] : []), ...overrides.split(" ").filter(Boolean)]) };
}

// HTML host roles and overrides per https://www.w3.org/TR/html-aria/#docconformance.
// Entries are limited to hosts whose authoring rules can be resolved from this evidence.
const buttonOverrides = "checkbox combobox gridcell link menuitem menuitemcheckbox menuitemradio option radio separator slider switch tab treeitem";
const button = policy("button", buttonOverrides);
const imageButton = policy("button", buttonOverrides.split(" ").filter(role => role !== "combobox").join(" "));
const heading = policy("heading", "none presentation tab doc-subtitle");
const anchor = policy("link", "button checkbox menuitem menuitemcheckbox menuitemradio option radio switch tab treeitem doc-backlink doc-biblioref doc-glossref doc-noteref");
const areaLink = policy("link");
const unlinkedArea = policy("generic", "button link");
const list = policy("list", "group listbox menu menubar none presentation radiogroup tablist toolbar tree directory");
const textbox = policy("textbox");
const textInput = policy("textbox", "combobox searchbox spinbutton");
const searchInput = policy("searchbox");
const combobox = policy("combobox", "menu");
const listbox = policy("listbox");
const checkbox = policy("checkbox", "menuitemcheckbox option switch");
const checkboxAsButton = policy("checkbox", "button menuitemcheckbox option switch");
const noExplicitRole = policy();
const inputWithoutRole = new Set(["color", "date", "datetime-local", "file", "hidden", "month", "password", "time", "week"]);
const inputPolicies = new Map([
  ["button", button], ["image", imageButton], ["reset", button], ["submit", button],
  ["number", policy("spinbutton")], ["radio", policy("radio", "menuitemradio")], ["range", policy("slider")],
]);
const simplePolicies = new Map([
  ["article", policy("article", "application document feed main none presentation region")],
  ["details", policy("group")], ["dialog", policy("dialog", "alertdialog")],
  ["hr", policy("separator", "none presentation doc-pagebreak")], ["main", policy("main")],
  ["menu", list], ["meter", policy("meter")], ["nav", policy("navigation", "menu menubar none presentation tablist doc-index doc-pagelist doc-toc")],
  ["ol", list], ["progress", policy("progressbar")], ["textarea", textbox], ["ul", list],
]);

function staticValue(attrs: SourceAttributes, name: string): string | boolean | null | undefined {
  if (!owns(attrs, name)) return null;
  const value = attrs[name];
  return typeof value === "string" && /\{\{|<%/.test(value) ? undefined : value;
}

function inputPolicy(attrs: SourceAttributes): NativeRolePolicy | undefined {
  const typeValue = staticValue(attrs, "type");
  if (typeValue === undefined || typeof typeValue === "boolean" || typeValue?.includes("&")) return;
  const type = typeValue?.toLowerCase() ?? "text";
  if (type === "checkbox") return staticValue(attrs, "aria-pressed") === null ? checkbox : checkboxAsButton;
  if (inputWithoutRole.has(type)) return noExplicitRole;
  const known = inputPolicies.get(type);
  if (known) return known;
  // An input's list semantics depend on its datalist target in the rendered tree.
  if (staticValue(attrs, "list") !== null) return;
  if (type === "search") return searchInput;
  return type === "email" || type === "tel" || type === "url" ? textbox : textInput;
}

function selectPolicy(attrs: SourceAttributes): NativeRolePolicy | undefined {
  const multiple = staticValue(attrs, "multiple");
  if (multiple !== undefined && multiple !== null && multiple !== false) return listbox;
  const size = staticValue(attrs, "size");
  if (size === undefined || typeof size === "boolean" || size?.includes("&")) return;
  const digits = /^[\t\n\f\r ]*\+?([0-9]+)/.exec(size ?? "")?.[1];
  if (Number(digits) > 1) return listbox;
  if (multiple !== undefined) return combobox;
}

export function nativeRolePolicy(tag: string, attrs: SourceAttributes, withinSelect = false): NativeRolePolicy | undefined {
  if (owns(attrs, "*") || owns(attrs, "is")) return;
  if (tag === "button") return withinSelect ? undefined : button;
  if (/^h[1-6]$/.test(tag)) return heading;
  if (tag === "input") return inputPolicy(attrs);
  if (tag === "select") return selectPolicy(attrs);
  if (tag === "a" || tag === "area") {
    const href = staticValue(attrs, "href");
    if (typeof href === "string") return tag === "a" ? anchor : areaLink;
    if (href === null && tag === "area") return unlinkedArea;
    return;
  }
  return simplePolicies.get(tag);
}

export function createHtmlSelectContext() {
  let selectDepth = 0;
  return {
    enter(node: Node) {
      if (node.type === "element" && node.tagName === "select") selectDepth++;
      return selectDepth > 0;
    },
    exit(node: Node) {
      if (node.type === "element" && node.tagName === "select") selectDepth--;
      return [];
    },
  };
}

export function jsxWithinSelect(path: NodePath<t.JSXElement>): boolean {
  return jsxNativeAncestors(path).some(ancestor => ancestor.tagName === "select");
}
