import * as t from "@babel/types";
import { owns } from "../element-evidence";
import type { SourceAttributes } from "../element-evidence";
import type { LintResult, Rule } from "../linter";
import { explicitWidgetRole, htmlWidgetAttributes, isHtmlWidgetTarget, jsxWidgetAttributes, jsxWidgetTag, matchesHtmlOpeningTag } from "./aria-widget-evidence";
import { createHtmlSelectContext, jsxWithinSelect, nativeRolePolicy } from "./native-role";
import type { NativeRolePolicy } from "./native-role";

const ruleName = "ariaAllowedAttr";

// Non-global states and properties for the supported roles. The table follows
// WAI-ARIA 1.2/1.3 and retains compatibility cases accepted by axe 4.13.
// https://www.w3.org/TR/wai-aria-1.2/#role_definitions
// https://www.w3.org/TR/wai-aria-1.3/#role_definitions
const roleAttributes: ReadonlyMap<string, readonly string[]> = new Map(Object.entries({
  button: "expanded pressed",
  checkbox: "checked expanded readonly required",
  combobox: "activedescendant autocomplete expanded orientation readonly required",
  heading: "expanded level",
  link: "expanded",
  listbox: "activedescendant expanded multiselectable orientation readonly required",
  menuitem: "expanded posinset setsize",
  menuitemcheckbox: "checked expanded posinset readonly setsize",
  menuitemradio: "checked expanded posinset readonly setsize",
  meter: "valuemax valuemin valuenow valuetext",
  option: "checked posinset selected setsize",
  progressbar: "expanded valuemax valuemin valuenow valuetext",
  radio: "checked posinset required setsize",
  searchbox: "activedescendant autocomplete multiline placeholder readonly required",
  separator: "orientation valuemax valuemin valuenow valuetext",
  slider: "orientation readonly required valuemax valuemin valuenow valuetext",
  spinbutton: "activedescendant readonly required valuemax valuemin valuenow valuetext",
  switch: "checked expanded readonly required",
  tab: "expanded posinset selected setsize",
  textbox: "activedescendant autocomplete multiline placeholder readonly required",
}).map(([role, attrs]) => [role, attrs.split(" ")]));

const roleSpecificAttributes = new Set([
  ...[...roleAttributes.values()].flat(),
  "colcount", "colindex", "colindextext", "colspan", "rowcount", "rowindex", "rowindextext", "rowspan", "sort",
]);

function findings(attrs: SourceAttributes, offset: number | undefined, host: NativeRolePolicy | undefined): LintResult[] {
  const explicitRole = explicitWidgetRole(attrs);
  if (explicitRole && host && !host.allowed.has(explicitRole)) return [];
  const hasNoRole = !owns(attrs, "role") || attrs.role === null || (typeof attrs.role === "string" && /^[\t\n\f\r ]*$/.test(attrs.role));
  const role = explicitRole ?? (hasNoRole ? host?.implicit : undefined);
  const allowed = role && roleAttributes.get(role);
  if (!allowed) return [];

  const results: LintResult[] = [];
  for (const [name, value] of Object.entries(attrs)) {
    if (!name.startsWith("aria-") || value == null) continue;
    const state = name.slice(5);
    if (!roleSpecificAttributes.has(state) || allowed.includes(state)) continue;
    const isFalse = value === false || value === "false";
    if (isFalse && (state === "required" || (state === "multiline" && owns(attrs, "contenteditable")))) continue;
    results.push({
      rule: ruleName, line: 0, column: 0, offset,
      message: `ARIA attribute "${name}" is unsupported on role="${role}". Use an attribute supported by this role.`,
    });
  }
  return results;
}

export default function ariaAllowedAttr(): Rule {
  let htmlSource = "";
  let vueSource: string | undefined;
  const selectContext = createHtmlSelectContext();
  return {
    name: ruleName,
    setHtmlContext({ content, filePath }) {
      htmlSource = content;
      vueSource = /\.vue$/i.test(filePath ?? "") ? content : undefined;
    },
    enterHtml(node) {
      const withinSelect = selectContext.enter(node);
      if (node.type !== "element" || !Object.keys(node.attrs).some(attr => /^(?::|v-bind:)?aria-/i.test(attr))
        || !isHtmlWidgetTarget(node, vueSource) || !matchesHtmlOpeningTag(node, htmlSource)) return [];
      const attrs = htmlWidgetAttributes(node, vueSource !== undefined);
      return findings(attrs, node.startIndex, nativeRolePolicy(node.tagName, attrs, withinSelect));
    },
    exitHtml: selectContext.exit,
    enterJsx(path) {
      const { openingElement: opening } = path.node;
      const tag = jsxWidgetTag(opening);
      if (!tag || !opening.attributes.some(attr => t.isJSXAttribute(attr) && t.isJSXIdentifier(attr.name)
        && /^aria-/i.test(attr.name.name))) return [];
      const attrs = jsxWidgetAttributes(opening);
      return findings(attrs, opening.start ?? undefined, nativeRolePolicy(tag, attrs, tag === "button" && jsxWithinSelect(path)));
    },
  };
}
