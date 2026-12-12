import * as t from "@babel/types";
import {
  htmlSourceAttributes,
  isKnownNativeTag,
  jsxSourceAttributes,
  owns,
  vueBindingExpression,
} from "../element-evidence";
import type { SourceAttributes } from "../element-evidence";
import type { LintResult, Rule } from "../linter";
import { firstConcreteAriaRole } from "./aria-role-tokens";

const ruleName = "requireAriaChecked";
const checkedRoles = new Set(["checkbox", "switch", "menuitemcheckbox", "menuitemradio"]);

function missingCheckedRole(attrs: SourceAttributes): string | undefined {
  if (owns(attrs, "*") || (owns(attrs, "aria-checked") && attrs["aria-checked"] !== null)) return;
  if (typeof attrs.role !== "string" || /[&{}]|<%/.test(attrs.role)) return;
  const role = firstConcreteAriaRole(attrs.role);
  return role && checkedRoles.has(role) ? role : undefined;
}

function needsAriaChecked(tag: string, attrs: SourceAttributes): boolean {
  if (tag !== "input") return true;
  if (owns(attrs, "type") && attrs.type === undefined) return false;
  const type = typeof attrs.type === "string" ? attrs.type.toLowerCase() : "";
  return type !== "checkbox" && type !== "radio";
}

function diagnostic(role: string, offset?: number): LintResult[] {
  return [{
    rule: ruleName,
    line: 0,
    column: 0,
    offset,
    message: `Custom role="${role}" is missing aria-checked. Set aria-checked to reflect the control's state.`,
  }];
}

function nativeVueTargetNeedsAriaChecked(expression: t.Expression, attrs: SourceAttributes): boolean {
  if (t.isConditionalExpression(expression)) {
    return nativeVueTargetNeedsAriaChecked(expression.consequent, attrs)
      && nativeVueTargetNeedsAriaChecked(expression.alternate, attrs);
  }
  return t.isStringLiteral(expression)
    && isKnownNativeTag(expression.value)
    && !["slot", "template"].includes(expression.value)
    && needsAriaChecked(expression.value, attrs);
}

export default function requireAriaChecked(): Rule {
  let vueSource: string | undefined;
  return {
    name: ruleName,
    setHtmlContext({ content, filePath }) {
      vueSource = /\.vue$/i.test(filePath ?? "") ? content : undefined;
    },
    enterHtml(node) {
      if (node.type !== "element") return [];
      const { tagName, startIndex } = node;
      const rawAttrs = Object.fromEntries(
        Object.entries(node.attrs).map(([name, value]) => [name.toLowerCase(), value])
      );
      if (vueSource === undefined) {
        const role = missingCheckedRole(rawAttrs);
        return role && isKnownNativeTag(tagName) && tagName !== "template"
          && !owns(rawAttrs, "is") && needsAriaChecked(tagName, rawAttrs)
          ? diagnostic(role, startIndex) : [];
      }

      // The HTML tokenizer records a dynamic Vue argument as its binding prefix.
      if (owns(rawAttrs, ":") || owns(rawAttrs, "v-bind:")) return [];
      const attrs = htmlSourceAttributes(rawAttrs);
      if (owns(attrs, "*")) return [];
      for (const name of ["role", "aria-checked", "type"]) {
        const expression = vueBindingExpression(rawAttrs, name);
        if (t.isStringLiteral(expression)) attrs[name] = expression.value;
        if (t.isNullLiteral(expression)) attrs[name] = null;
      }
      const role = missingCheckedRole(attrs);
      if (!role || !vueSource.startsWith(`<${tagName}`, startIndex)) return [];
      if (tagName === "component") {
        const target = vueBindingExpression(rawAttrs, "is")
          ?? (owns(rawAttrs, "is") && attrs.is !== undefined ? t.stringLiteral(rawAttrs.is) : undefined);
        return target && nativeVueTargetNeedsAriaChecked(target, attrs) ? diagnostic(role, startIndex) : [];
      }
      return isKnownNativeTag(tagName) && !["slot", "template"].includes(tagName)
        && !owns(attrs, "is") && needsAriaChecked(tagName, attrs)
        ? diagnostic(role, startIndex) : [];
    },
    enterJsx(path) {
      const opening = path.node.openingElement;
      if (!t.isJSXIdentifier(opening.name) || !isKnownNativeTag(opening.name.name)) return [];
      const attrs = jsxSourceAttributes(opening);
      const role = missingCheckedRole(attrs);
      return role && !owns(attrs, "is") && needsAriaChecked(opening.name.name, attrs)
        ? diagnostic(role, opening.start ?? undefined) : [];
    },
  };
}
