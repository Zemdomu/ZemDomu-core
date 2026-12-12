import { concealed, owns } from "../element-evidence";
import type { StyledElement } from "./stylesheet-visibility";

export const inactiveListboxContainers = new Set([
  "iframe", "noscript", "script", "select", "slot", "style", "template", "textarea", "title",
]);

export function listboxPathMayBeInactive({ tag, attrs }: StyledElement): boolean {
  const busy = attrs["aria-busy"];
  return inactiveListboxContainers.has(tag) || concealed(attrs) || String(attrs["aria-hidden"]).toLowerCase() === "true"
    || (owns(attrs, "aria-busy") && busy !== null && busy !== false && busy !== "false")
    || (owns(attrs, "popover") && attrs.popover !== null)
    || owns(attrs, "v-pre") || owns(attrs, "v-if") || owns(attrs, "v-else") || owns(attrs, "v-else-if")
    || owns(attrs, "v-for") || (owns(attrs, "v-show") && attrs["v-show"] !== "true")
    || /(?:^|;)\s*content-visibility\s*:\s*hidden\b/i.test(String(attrs.style ?? ""))
    || ((tag === "details" || tag === "dialog") && (attrs.open == null || attrs.open === false));
}
