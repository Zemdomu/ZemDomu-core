import * as t from "@babel/types";
import { isKnownNativeTag, owns, vueBindingExpression } from "../element-evidence";
import type { LintResult, Rule } from "../linter";
import { abstractRoles, ariaRoleTokens, firstConcreteAriaRole } from "./aria-role-tokens";
import { htmlWidgetAttributes, jsxWidgetAttributes, matchesHtmlOpeningTag } from "./aria-widget-evidence";
import { createHtmlSelectContext, jsxWithinSelect, nativeRolePolicy } from "./native-role";
import type { NativeRolePolicy } from "./native-role";

// WAI-ARIA states and properties, including legacy names and draft additions
// already accepted by browsers or axe. Deprecation and value checks are separate.
const ariaAttributes = words(`
  aria-actions aria-activedescendant aria-atomic aria-autocomplete aria-braillelabel
  aria-brailleroledescription aria-busy aria-checked aria-colcount aria-colindex
  aria-colindextext aria-colspan aria-controls aria-current aria-describedby
  aria-description aria-details aria-disabled aria-dropeffect aria-errormessage
  aria-expanded aria-flowto aria-grabbed aria-haspopup aria-hidden aria-invalid
  aria-keyshortcuts aria-label aria-labelledby aria-level aria-live aria-modal
  aria-multiline aria-multiselectable aria-orientation aria-owns aria-placeholder
  aria-posinset aria-pressed aria-readonly aria-relevant aria-required aria-roledescription
  aria-rowcount aria-rowindex aria-rowindextext aria-rowspan aria-selected aria-setsize
  aria-sort aria-valuemax aria-valuemin aria-valuenow aria-valuetext
`);

function words(source: string): Set<string> {
  return new Set(source.trim().split(/\s+/));
}

function literalString(value: t.Node | null | undefined): string | undefined {
  if (t.isStringLiteral(value)) return value.value;
  if (t.isTemplateLiteral(value) && value.expressions.length === 0) return value.quasis[0].value.cooked ?? undefined;
}

function invalidRole(value: string | undefined): string | undefined {
  if (value === undefined) return;
  const tokens = ariaRoleTokens(value);
  const abstract = tokens.find(token => abstractRoles.has(token));
  if (abstract) return `Role "${abstract}" is abstract. Use a concrete role that describes the element.`;
  if (tokens.length && !firstConcreteAriaRole(value)) {
    return `Role "${value}" has no recognized ARIA role. Use a concrete role that describes the element.`;
  }
}

type ARIAAuthoringRule = "ariaValidAttr" | "ariaRoles";

function ariaAuthoringRule(name: ARIAAuthoringRule): Rule {
  let htmlSource = "";
  let vueSource: string | undefined;
  const checkNames = name === "ariaValidAttr";
  const selectContext = checkNames ? undefined : createHtmlSelectContext();

  function report(message: string, offset: number | undefined): LintResult {
    return { rule: name, message, line: 0, column: 0, offset };
  }

  function checkAttributes(names: string[], offset: number | undefined): LintResult[] {
    return [...new Set(names)].filter(attr => attr.startsWith("aria-") && !ariaAttributes.has(attr))
      .map(attr => report(`Unknown ARIA attribute "${attr}". Check the spelling or use a defined ARIA attribute.`, offset));
  }

  function checkRole(value: string, offset: number | undefined, tag: string, host: NativeRolePolicy | undefined): LintResult[] {
    const message = invalidRole(value);
    if (message) return [report(message, offset)];
    const role = firstConcreteAriaRole(value);
    if (role && host && !host.allowed.has(role)) {
      return [report(`Role "${role}" is not allowed on <${tag}>. Use a permitted role or a different element.`, offset)];
    }
    return [];
  }

  return {
    name,
    setHtmlContext({ content, filePath }) {
      htmlSource = content;
      vueSource = /\.vue$/i.test(filePath ?? "") ? content : undefined;
    },
    enterHtml(node) {
      const withinSelect = selectContext?.enter(node);
      if (node.type !== "element" || node.tagName === "template") return [];
      if (vueSource !== undefined && (!isKnownNativeTag(node.tagName)
        || !matchesHtmlOpeningTag(node, vueSource, true))) return [];

      const attrs = Object.fromEntries(Object.entries(node.attrs)
        .map(([attr, value]) => [attr.toLowerCase(), value]));
      if (vueSource !== undefined && (owns(attrs, ":") || owns(attrs, "v-bind:"))) return [];

      if (checkNames) {
        const names = Object.keys(attrs);
        return checkAttributes(vueSource === undefined ? names : names.map(attr =>
          /^(?::|v-bind:)(aria-[\w-]*)(?:\.attr)?$/.exec(attr)?.[1] ?? attr), node.startIndex);
      }

      if (vueSource !== undefined && (owns(attrs, "v-bind")
        || Object.keys(attrs).some(attr => /^(?::|v-bind:)role\./.test(attr)))) return [];
      const bound = vueSource !== undefined && (owns(attrs, ":role") || owns(attrs, "v-bind:role"));
      const value = bound ? literalString(vueBindingExpression(attrs, "role")) : attrs.role;
      // The HTML tokenizer keeps entity references and template interpolation as source text.
      if (value === undefined || /[&{}]|<%/.test(value)) return [];
      const host = matchesHtmlOpeningTag(node, htmlSource)
        ? nativeRolePolicy(node.tagName, htmlWidgetAttributes(node, vueSource !== undefined), withinSelect)
        : undefined;
      return checkRole(value, node.startIndex, node.tagName, host);
    },
    exitHtml: selectContext?.exit,
    enterJsx(path) {
      const opening = path.node.openingElement;
      if (!t.isJSXIdentifier(opening.name) || !isKnownNativeTag(opening.name.name) || opening.name.name === "template") return [];
      const offset = opening.start ?? undefined;
      if (checkNames) {
        const names = opening.attributes.flatMap(attr => t.isJSXAttribute(attr) && t.isJSXIdentifier(attr.name)
          ? [attr.name.name.toLowerCase()] : []);
        return checkAttributes(names, offset);
      }
      // The last JSX attribute wins, including an opaque trailing spread.
      let role: string | undefined;
      for (const attr of opening.attributes) {
        if (t.isJSXSpreadAttribute(attr)) role = undefined;
        else if (t.isJSXIdentifier(attr.name, { name: "role" })) {
          role = literalString(t.isJSXExpressionContainer(attr.value) ? attr.value.expression : attr.value);
        }
      }
      if (role === undefined) return [];
      const tag = opening.name.name;
      const host = nativeRolePolicy(tag, jsxWidgetAttributes(opening), tag === "button" && jsxWithinSelect(path));
      return checkRole(role, offset, tag, host);
    },
  };
}

export const ariaValidAttr = () => ariaAuthoringRule("ariaValidAttr");
export const ariaRoles = () => ariaAuthoringRule("ariaRoles");
