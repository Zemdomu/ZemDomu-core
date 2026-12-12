import { owns } from "../element-evidence";
import type { SourceAttributes } from "../element-evidence";
import type { LintResult, Rule } from "../linter";
import type { VueAutocompleteTarget } from "../vue-autocomplete-semantics";
import { htmlWidgetAttributes, isHtmlWidgetTarget, jsxWidgetAttributes, jsxWidgetTag } from "./aria-widget-evidence";

const ruleName = "validAutocomplete";
const contactFields = new Set([
  "tel", "tel-country-code", "tel-national", "tel-area-code", "tel-local", "tel-local-prefix",
  "tel-local-suffix", "tel-extension", "email", "impp",
]);
const contactTypes = new Set(["home", "work", "mobile", "fax", "pager"]);
const fields = new Set([
  "name", "honorific-prefix", "given-name", "additional-name", "family-name", "honorific-suffix",
  "nickname", "username", "new-password", "current-password", "one-time-code", "organization-title",
  "organization", "street-address", "address-line1", "address-line2", "address-line3", "address-level4",
  "address-level3", "address-level2", "address-level1", "country", "country-name", "postal-code",
  "cc-name", "cc-given-name", "cc-additional-name", "cc-family-name", "cc-number", "cc-exp",
  "cc-exp-month", "cc-exp-year", "cc-csc", "cc-type", "transaction-currency", "transaction-amount",
  "language", "bday", "bday-day", "bday-month", "bday-year", "sex", "url", "photo",
  ...contactFields,
]);

export function isAutocompleteControl(tag: string): boolean {
  return tag === "input" || tag === "select" || tag === "textarea";
}

// HTML's ordered autofill tokens, including contact hints and the WebAuthn suffix.
function invalidAutocomplete(tag: string, attrs: SourceAttributes): boolean {
  const value = attrs.autocomplete;
  if (owns(attrs, "*") || owns(attrs, "is") || typeof value !== "string" || /&|\{\{|<%/.test(value)) return false;
  const normalized = value.toLowerCase();
  if (tag === "form") return normalized !== "on" && normalized !== "off";
  const tokens = normalized.split(/[\t\n\f\r ]+/).filter(Boolean);
  if (tokens.length === 1 && (tokens[0] === "on" || tokens[0] === "off")) {
    return tag === "input" && typeof attrs.type === "string" && attrs.type.toLowerCase() === "hidden";
  }
  if (tokens[tokens.length - 1] === "webauthn") {
    if (tag === "select") return true;
    tokens.pop();
  }
  if (tokens[0]?.startsWith("section-")) tokens.shift();
  if (tokens[0] === "shipping" || tokens[0] === "billing") tokens.shift();
  if (contactTypes.has(tokens[0])) {
    tokens.shift();
    return tokens.length !== 1 || !contactFields.has(tokens[0]);
  }
  return tokens.length !== 1 || !fields.has(tokens[0]);
}

function check(tag: string, attrs: SourceAttributes, offset?: number): LintResult[] {
  if (!invalidAutocomplete(tag, attrs)) return [];
  return [{
    rule: ruleName,
    line: 0,
    column: 0,
    offset,
    message: `Invalid autocomplete value "${attrs.autocomplete}" for <${tag}>. Use valid HTML autocomplete tokens in order.`,
  }];
}

export default function validAutocomplete(vueTargets?: ReadonlyMap<number, VueAutocompleteTarget>): Rule {
  let vueSource: string | undefined;
  return {
    name: ruleName,
    setHtmlContext({ content, filePath }) {
      vueSource = /\.vue$/i.test(filePath ?? "") ? content : undefined;
    },
    enterHtml(node) {
      if (node.type !== "element") return [];
      const { tagName, startIndex } = node;
      const target = vueSource === undefined ? undefined : vueTargets?.get(startIndex);
      if (!target && ((!isAutocompleteControl(tagName) && tagName !== "form") || !isHtmlWidgetTarget(node, vueSource))) return [];
      const attrs = htmlWidgetAttributes(node, vueSource !== undefined);
      if (target) {
        return check(target.tag, { ...attrs, type: target.forwardsType ? attrs.type : target.type }, startIndex);
      }
      return check(tagName, attrs, startIndex);
    },
    enterJsx(path) {
      const opening = path.node.openingElement;
      const tag = jsxWidgetTag(opening);
      return tag && (isAutocompleteControl(tag) || tag === "form")
        ? check(tag, jsxWidgetAttributes(opening), opening.start ?? undefined) : [];
    },
  };
}
