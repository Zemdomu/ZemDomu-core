import * as t from "@babel/types";
import { htmlSourceAttributes, isKnownNativeTag, owns, vueBindingExpression } from "../element-evidence";
import type { LintResult, Rule } from "../linter";
import { jsxComboboxNeedsAriaControls } from "./combobox-jsx-evidence";

const ruleName = "requireComboboxAriaControls";

function missingControls(offset?: number): LintResult[] {
  return [{
    rule: ruleName,
    line: 0,
    column: 0,
    offset,
    message: "Open combobox is missing aria-controls. Reference the id of its popup.",
  }];
}

export default function requireComboboxAriaControls(): Rule {
  let vueSource: string | undefined;
  return {
    name: ruleName,
    setHtmlContext({ content, filePath }) {
      vueSource = /\.vue$/i.test(filePath ?? "") ? content : undefined;
    },
    enterHtml(node) {
      if (node.type !== "element" || !isKnownNativeTag(node.tagName)
        || node.tagName === "template" || node.tagName === "slot") return [];
      const raw = Object.fromEntries(
        Object.entries(node.attrs).map(([name, value]) => [name.toLowerCase(), value])
      );
      if (vueSource === undefined) {
        return raw.role?.trim().split(/[\t\n\f\r ]+/, 1)[0] === "combobox"
          && raw["aria-expanded"] === "true" && !owns(raw, "aria-controls") && !owns(raw, "is")
          ? missingControls(node.startIndex) : [];
      }

      if (!vueSource.startsWith(`<${node.tagName}`, node.startIndex)
        || owns(raw, ":") || owns(raw, "v-bind:")) return [];
      const attrs = htmlSourceAttributes(raw);
      if (owns(attrs, "*") || owns(attrs, "is")
        || (owns(attrs, "aria-controls") && !t.isNullLiteral(vueBindingExpression(raw, "aria-controls")))) return [];
      const boundRole = vueBindingExpression(raw, "role");
      const role = t.isStringLiteral(boundRole) ? boundRole.value : attrs.role;
      if (typeof role !== "string" || role.trim().split(/[\t\n\f\r ]+/, 1)[0] !== "combobox") return [];
      const expanded = vueBindingExpression(raw, "aria-expanded");
      const open = attrs["aria-expanded"] === "true" || t.isStringLiteral(expanded, { value: "true" })
        || t.isBooleanLiteral(expanded, { value: true })
        || (t.isIdentifier(expanded) && expanded.name === raw["v-if"]?.trim());
      return open ? missingControls(node.startIndex) : [];
    },
    enterJsx(path) {
      return jsxComboboxNeedsAriaControls(path)
        ? missingControls(path.node.openingElement.start ?? undefined) : [];
    },
  };
}
