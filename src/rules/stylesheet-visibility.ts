import { parse } from "postcss";
import type { Container, Document, Rule as CssRule } from "postcss";
import selectorParser from "postcss-selector-parser";
import type { Selector } from "postcss-selector-parser";
import { owns } from "../element-evidence";
import type { SourceAttributes } from "../element-evidence";

type Property = "display" | "visibility" | "opacity";
type Match = "yes" | "no" | "maybe";
type Specificity = readonly [ids: number, classes: number, tags: number];

export interface StyledElement {
  tag: string;
  attrs: SourceAttributes;
  documentBody?: boolean;
}

interface VisibilityRule {
  property: Property;
  hides: boolean;
  shows?: boolean;
  important: boolean;
  match: (path: readonly StyledElement[], index: number) => Match;
  specificity?: Specificity;
  sheet: number;
  order: number;
}

function staticAttribute(attrs: SourceAttributes, name: string): string | null | undefined {
  if (owns(attrs, "*") || (owns(attrs, name) && attrs[name] === undefined)) return undefined;
  const value = attrs[name];
  if (typeof value === "string" && /[{}]/.test(value)) return undefined;
  return value == null ? null : String(value);
}

type Identity = { name: "class" | "id"; value: string };

function matchesIdentity({ attrs }: StyledElement, { name, value }: Identity, ignoreCase = false): Match {
  let actual = staticAttribute(attrs, name);
  if (actual === undefined) return "maybe";
  if (ignoreCase && actual !== null) {
    actual = actual.toLowerCase();
    value = value.toLowerCase();
  }
  const matches = name === "class" ? actual?.split(/\s+/).includes(value) : actual === value;
  return matches ? "yes" : "no";
}

function requiredAncestorIdentities(selector: Selector, lastCombinator: number): Identity[][] {
  if (lastCombinator === -1) return [];
  // A remaining nesting reference can change which element a compound refers to.
  let unresolvedNesting = false;
  selector.walkNesting(() => {
    unresolvedNesting = true;
    return false;
  });
  if (unresolvedNesting) return [];
  const compounds: Identity[][] = [];
  let identities: Identity[] = [];
  for (const node of selector.nodes.slice(0, lastCombinator + 1)) {
    if (node.type === "combinator") {
      // A sibling combinator can qualify an element outside the ancestor path.
      if (node.value.trim() !== "" && node.value.trim() !== ">") return [];
      if (identities.length) compounds.unshift(identities);
      identities = [];
    } else if (node.type === "class" || node.type === "id") {
      identities.push({ name: node.type, value: node.value });
    }
  }
  return compounds;
}

function ancestorsCouldMatch(path: readonly StyledElement[], subjectIndex: number, compounds: Identity[][]): boolean {
  // An isolated fragment can be mounted under additional, unknown ancestors.
  if (!compounds.length || !path[path.length - 2]?.documentBody) return true;
  let index = subjectIndex + 1;
  for (const identities of compounds) {
    // ID and class selectors can be case-insensitive in quirks mode.
    while (index < path.length && identities.some(identity => matchesIdentity(path[index], identity, true) === "no")) {
      index++;
    }
    if (index === path.length) return false;
    index++;
  }
  return true;
}

interface CompiledSelector {
  specificity?: Specificity;
  match(path: readonly StyledElement[], index: number): Match;
}

function compileSelector(selector: Selector, conditional: boolean, resolveAncestors = false): CompiledSelector {
  const specificity: [number, number, number] = [0, 0, 0];
  const tests: Array<(element: StyledElement) => Match> = [];
  let lastCombinator = -1;
  for (let index = 0; index < selector.nodes.length; index++) {
    if (selector.nodes[index].type === "combinator") lastCombinator = index;
  }
  const ancestors = requiredAncestorIdentities(selector, lastCombinator);
  const combinator = selector.nodes[lastCombinator]?.value?.trim();
  let prefix: CompiledSelector | undefined;
  if (resolveAncestors && lastCombinator !== -1 && (combinator === "" || combinator === ">")) {
    const ancestor = selector.clone();
    ancestor.nodes.slice(lastCombinator).forEach(node => node.remove());
    prefix = compileSelector(ancestor, conditional, true);
  }
  let uncertain = lastCombinator !== -1 && !prefix?.specificity;
  for (const node of selector.nodes.slice(lastCombinator + 1)) {
    if (node.type === "comment" || (node.type === "universal" && !("namespace" in node && node.namespace))) continue;
    if (node.type === "tag" && !node.namespace) {
      specificity[2]++;
      tests.push(({ tag }) => tag === node.value.toLowerCase() ? "yes" : "no");
    } else if (node.type === "class" || node.type === "id") {
      specificity[node.type === "class" ? 1 : 0]++;
      const identity: Identity = { name: node.type, value: node.value };
      tests.push(element => matchesIdentity(element, identity));
    } else if (node.type === "attribute" && !node.namespace && (!node.operator || node.operator === "=")) {
      specificity[1]++;
      tests.push(({ attrs }) => {
        const value = staticAttribute(attrs, node.attribute.toLowerCase());
        if (value === undefined) return "maybe";
        if (value === null) return "no";
        if (!node.operator) return "yes";
        const matches = node.insensitive ? value.toLowerCase() === node.value?.toLowerCase() : value === node.value;
        return matches ? "yes" : "no";
      });
    } else {
      uncertain = true;
    }
  }
  if (prefix?.specificity) {
    for (let index = 0; index < specificity.length; index++) specificity[index] += prefix.specificity[index];
  }
  return {
    specificity: uncertain || conditional ? undefined : specificity,
    match(path: readonly StyledElement[], index: number): Match {
      const states = tests.map(test => test(path[index]));
      if (states.includes("no") || !ancestorsCouldMatch(path, index, ancestors)) return "no";
      if (prefix) {
        const end = combinator === ">" ? Math.min(index + 2, path.length) : path.length;
        const matches: Match[] = [];
        for (let ancestor = index + 1; ancestor < end; ancestor++) matches.push(prefix.match(path, ancestor));
        if (!matches.includes("yes")) {
          // A fragment may be mounted under ancestors outside the file.
          return path.some(element => element.documentBody) && !matches.includes("maybe") ? "no" : "maybe";
        }
      }
      return conditional || uncertain || states.includes("maybe") ? "maybe" : "yes";
    },
  };
}

function selectorsFor(rule: CssRule): { selectors: string[]; conditional: boolean } {
  let selectors = rule.selectors;
  let conditional = false;
  for (let parent: Container | Document | undefined = rule.parent; parent; parent = parent.parent) {
    if (parent.type === "atrule") conditional = true;
    if (parent.type !== "rule") continue;
    const parents = (parent as CssRule).selectors;
    // A selector list uses the specificity of its most specific parent for nesting.
    if (parents.length > 1) conditional = true;
    if (parents.length * selectors.length > 256) return { selectors: ["*"], conditional: true };
    selectors = parents.flatMap(base => selectors.map(selector =>
      selector.startsWith("&") ? base + selector.slice(1) : `${base} ${selector}`));
  }
  return { selectors, conditional };
}

const cache = new WeakMap<readonly string[], { sources: readonly string[]; rules: VisibilityRule[] }>();
const hoverCache = new WeakMap<readonly string[], { sources: readonly string[]; rules: VisibilityRule[] }>();
const normalProperties = ["display", "visibility"] as const;
const hoverProperties = ["display", "visibility", "opacity"] as const;

function compile(stylesheets: readonly string[], forHover = false): VisibilityRule[] {
  const cacheForMode = forHover ? hoverCache : cache;
  const properties = forHover ? hoverProperties : normalProperties;
  const existing = cacheForMode.get(stylesheets);
  if (existing && existing.sources.length === stylesheets.length
    && existing.sources.every((source, index) => source === stylesheets[index])) return existing.rules;
  const rules: VisibilityRule[] = [];
  stylesheets.forEach((css, sheet) => {
    const addUnknownOverrides = () => {
      for (const property of properties) {
        rules.push({ property, hides: false, important: true, match: () => "maybe", sheet, order: rules.length });
      }
    };
    try {
      const root = parse(css);
      root.walkAtRules(forHover ? /^(import|use|forward|include|extend)$/i : /^import$/i, () => {
        addUnknownOverrides();
        return false;
      });
      root.walkDecls(forHover ? /^(display|visibility|opacity|all)$/i : /^(display|visibility|all)$/i, declaration => {
        const parent = declaration.parent;
        if (parent?.type !== "rule") return;
        const { selectors, conditional } = selectorsFor(parent);
        const property = declaration.prop.toLowerCase();
        const value = declaration.value.trim().toLowerCase();
        const opacity = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)%?$/.test(value) ? Number.parseFloat(value) : undefined;
        const affected = property === "all" ? properties : [property as Property];
        const order = rules.length;
        for (const selector of selectorParser().astSync(selectors.join(",")).nodes) {
          for (const name of affected) rules.push({
            ...compileSelector(selector, conditional, forHover),
            property: name,
            hides: name === "display" ? value === "none" : name === "opacity" ? opacity !== undefined && opacity <= 0
              : value === "hidden" || value === "collapse",
            ...(forHover && property !== "all" ? {
              shows: name === "opacity" ? opacity !== undefined && opacity > 0
                : name === "visibility" ? value === "visible"
                  : /^(?:(?:inline-)?(?:block|flex|grid|table)|inline|contents|list-item|flow-root)$/.test(value),
            } : {}),
            important: declaration.important === true,
            sheet,
            order,
          });
        }
      });
    } catch {
      // An unreadable stylesheet or selector leaves the cascade unresolved.
      addUnknownOverrides();
    }
  });
  cacheForMode.set(stylesheets, { sources: [...stylesheets], rules });
  return rules;
}

function compareSpecificity(a: Specificity, b: Specificity): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

function canOverride(candidate: VisibilityRule, hidden: VisibilityRule): boolean {
  if (candidate.important !== hidden.important) return candidate.important;
  if (!candidate.specificity || !hidden.specificity) return true;
  const specificity = compareSpecificity(candidate.specificity, hidden.specificity);
  if (specificity !== 0) return specificity > 0;
  // The attachment order of explicit, linked, and embedded sheets can vary.
  return candidate.sheet !== hidden.sheet || candidate.order >= hidden.order;
}

type VisibilityEvidence = "hidden" | "could-show" | "inherits";

function stateFor(path: readonly StyledElement[], index: number, property: Property, rules: VisibilityRule[]): VisibilityEvidence {
  const element = path[index];
  if (new RegExp(`(?:^|;)\\s*(?:${property}|all)\\s*:`, "i").test(String(element.attrs.style ?? ""))) {
    // Explicit inline hiding is already accounted for by the focus rule.
    return "could-show";
  }
  const visible: VisibilityRule[] = [];
  const hidden: VisibilityRule[] = [];
  for (const rule of rules) {
    if (rule.property !== property) continue;
    const match = rule.match(path, index);
    if (match === "no") continue;
    if (!rule.hides) visible.push(rule);
    else if (match === "yes") hidden.push(rule);
  }
  if (hidden.some(rule => !visible.some(other => canOverride(other, rule)))) return "hidden";
  return visible.length ? "could-show" : "inherits";
}

/** Unconditional compound selectors establish hiding. Known ancestry can disprove an override. */
export function createStylesheetVisibility(stylesheets: readonly string[]): (path: StyledElement[]) => boolean {
  const rules = compile(stylesheets);
  if (!rules.length) return () => false;
  return path => {
    if (path.some((_, index) => stateFor(path, index, "display", rules) === "hidden")) return true;
    for (let index = 0; index < path.length; index++) {
      const state = stateFor(path, index, "visibility", rules);
      if (state !== "inherits") return state === "hidden";
    }
    return false;
  };
}

/** Prove that a known class change reveals an element. A possible CSS focus reveal keeps the off state unresolved. */
export function createHoverReveal(stylesheets: readonly string[]) {
  const rules = compile(stylesheets, true);
  return (before: StyledElement[], after: StyledElement[]): boolean => hoverProperties.some(property => {
    if (stateFor(before, 0, property, rules) !== "hidden") return false;
    if (after.some((_, index) => hoverProperties.some(prop => stateFor(after, index, prop, rules) === "hidden"))) return false;
    const matches = rules.filter(rule => rule.property === property && rule.match(after, 0) !== "no");
    return matches.some(rule => rule.shows && rule.match(after, 0) === "yes"
      && !matches.some(hidden => hidden.hides && canOverride(hidden, rule)));
  });
}
