import { parse as parseHtmlDom, ElementNode, Node } from "./simpleHtmlParser";
import { parse as parseJs } from "@babel/parser";
import traverse, { NodePath } from "@babel/traverse";
import * as t from "@babel/types";
import type { PerformanceRecorder } from "./performance-diagnostics";
import requireAltText from "./rules/requireAltText";
import requireSectionHeading from "./rules/requireSectionHeading";
import enforceHeadingOrder from "./rules/enforceHeadingOrder";
import singleH1 from "./rules/singleH1";
import requireLabelForFormControls from "./rules/requireLabelForFormControls";
import enforceListNesting from "./rules/enforceListNesting";
import requireLinkText from "./rules/requireLinkText";
import requireTableCaption from "./rules/requireTableCaption";
import preventEmptyInlineTags from "./rules/preventEmptyInlineTags";
import requireHrefOnAnchors from "./rules/requireHrefOnAnchors";
import requireButtonText from "./rules/requireButtonText";
import requireIframeTitle from "./rules/requireIframeTitle";
import requireHtmlLang from "./rules/requireHtmlLang";
import requireImageInputAlt from "./rules/requireImageInputAlt";
import requireNavLinks from "./rules/requireNavLinks";
import uniqueIds from "./rules/uniqueIds";
import noTabindexGreaterThanZero from "./rules/noTabindexGreaterThanZero";
import preventZemdomuPlaceholders from "./rules/preventZemdomuPlaceholders";
import requireDocumentTitle from "./rules/requireDocumentTitle";
import requireSingleMain from "./rules/requireSingleMain";
import ariaValidAttrValue from "./rules/ariaValidAttrValue";
import requirePageH1 from "./rules/requirePageH1";
import requireKeyboardInteraction from "./rules/requireKeyboardInteraction";
import noNestedInteractive from "./rules/noNestedInteractive";
import validAriaReferences from "./rules/validAriaReferences";
import requireAriaChecked from "./rules/requireAriaChecked";
import requireComboboxAriaControls from "./rules/requireComboboxAriaControls";
import ariaHiddenFocus from "./rules/ariaHiddenFocus";
import { ariaRoles, ariaValidAttr } from "./rules/aria-authoring";
import ariaAllowedAttr from "./rules/ariaAllowedAttr";
import requireAriaWidgetName from "./rules/requireAriaWidgetName";
import validAutocomplete from "./rules/validAutocomplete";
import requireDialogName from "./rules/requireDialogName";
import requireHoverKeyboardAccess from "./rules/requireHoverKeyboardAccess";
import requireActiveDescendantFocus from "./rules/requireActiveDescendantFocus";
import requireOpenListboxOptions from "./rules/requireOpenListboxOptions";
import allowViewportZoom from "./rules/allowViewportZoom";
import requireAriaParent from "./rules/requireAriaParent";
import noUnsupportedListboxControls from "./rules/noUnsupportedListboxControls";
import type { VueAutocompleteTarget } from "./vue-autocomplete-semantics";
import { applyJsxComponentTemplates } from "./jsx-component-semantics";
import type { JsxComponentTemplate } from "./jsx-component-semantics";
import { applyRuleCode } from "./rule-codes";
import type {
  SemanticComponentId,
  SemanticCompositionId,
  SemanticGraph,
} from "./semantic-graph";
import type { SemanticPageDocument } from "./page-model";

const builtInRules: Record<string, (options: LinterOptions) => Rule> = {
  requireSectionHeading,
  enforceHeadingOrder,
  singleH1,
  requireAltText,
  requireLabelForFormControls,
  enforceListNesting,
  requireLinkText,
  requireTableCaption,
  preventEmptyInlineTags,
  requireHrefOnAnchors,
  requireButtonText,
  requireIframeTitle,
  requireHtmlLang,
  requireImageInputAlt,
  requireNavLinks,
  uniqueIds,
  noTabindexGreaterThanZero,
  preventZemdomuPlaceholders,
  requireDocumentTitle,
  requireSingleMain,
  ariaValidAttrValue,
  requirePageH1,
  requireKeyboardInteraction,
  noNestedInteractive,
  validAriaReferences,
  requireAriaChecked,
  requireComboboxAriaControls,
  ariaHiddenFocus: options => ariaHiddenFocus(options.stylesheets),
  ariaValidAttr,
  ariaRoles,
  ariaAllowedAttr,
  requireAriaWidgetName: options => requireAriaWidgetName(options.stylesheets),
  validAutocomplete: options => validAutocomplete(options.vueAutocompleteTargets),
  requireDialogName: options => requireDialogName(options.stylesheets),
  requireHoverKeyboardAccess: options => requireHoverKeyboardAccess(options.hoverStylesheets ?? options.stylesheets),
  requireActiveDescendantFocus: options => requireActiveDescendantFocus(options.stylesheets),
  requireOpenListboxOptions: options => requireOpenListboxOptions(options.stylesheets),
  allowViewportZoom,
  requireAriaParent: options => requireAriaParent(options.stylesheets),
  noUnsupportedListboxControls: options => noUnsupportedListboxControls(options.stylesheets),
};
export type RuleSeverity = "error" | "warning" | "off";

export interface LinterOptions {
  rules?: Record<string, RuleSeverity>;
  customRules?: Rule[];
  /** CSS source known to apply to the markup, for static visibility checks. */
  stylesheets?: readonly string[];
  /** Internal, local stylesheets referenced by the hovered component source. */
  hoverStylesheets?: readonly string[];
  /** Optional file path for better error messages */
  filePath?: string;
  /** Force HTML parsing instead of JSX/TSX parsing */
  forceHtml?: boolean;
  /** Optional performance recorder */
  perf?: PerformanceRecorder;
  /** Internal, proven direct local wrappers supplied by ProjectLinter. */
  jsxComponentTemplates?: ReadonlyMap<string, JsxComponentTemplate>;
  /** Internal, proven Vue autocomplete forwarding at template-relative source offsets. */
  vueAutocompleteTargets?: ReadonlyMap<number, VueAutocompleteTarget>;
  /** Internal: share a successfully parsed, unmodified source AST with project analysis. */
  captureSourceAst?: (ast: t.File) => void;
}

export interface LintResult {
  line: number;
  column: number;
  /** Zero-based absolute source offset for reliable editor actions. */
  offset?: number;
  message: string;
  rule: string;
  code?: string;
  severity?: RuleSeverity;
  filePath?: string;
  /** Internal page identity used by composed-page analysis. */
  pageId?: string;
  /** Internal resolved component instance used by composed-page analysis. */
  pageComponentPath?: SemanticComponentId[];
  pageCompositionPath?: SemanticCompositionId[];
  /** Internal marker: page analysis proved the matching file finding invalid. */
  pageSuppression?: boolean;
  /** False when editing the shared source cannot fix an instance-level conflict. */
  pageEditSafe?: boolean;
  related?: Array<{
    filePath: string;
    line: number;
    column: number;
    message?: string;
  }>;
}

export interface Rule {
  name: string;
  /** Called before traversal begins */
  init?: () => void;
  setHtmlContext?: (ctx: { content: string; lineIndex: number[]; filePath?: string; root?: ElementNode }) => void;
  enterHtml?: (node: Node) => LintResult[];
  exitHtml?: (node: Node) => LintResult[];
  enterJsx?: (path: NodePath<t.JSXElement>) => LintResult[];
  exitJsx?: (path: NodePath<t.JSXElement>) => LintResult[];
  /** Called after traversal finishes */
  end?: () => LintResult[];
  /** Analyze one resolved composed page using the same registered rule. */
  analyzePage?: (context: PageRuleContext) => LintResult[];
  // Support simple custom rules
  test?: (node: Node | t.Node) => boolean;
  message?: string;
}

export interface PageRuleContext {
  page: SemanticPageDocument;
  graph: SemanticGraph;
  /** File-level results are available for conservative candidate refinement. */
  fileResults: ReadonlyMap<string, readonly LintResult[]>;
}

const defaultOptions: LinterOptions = {
  rules: {
    requireSectionHeading: "warning",
    enforceHeadingOrder: "error",
    singleH1: "warning",
    requireAltText: "error",
    requireLabelForFormControls: "error",
    enforceListNesting: "error",
    requireLinkText: "error",
    requireTableCaption: "warning",
    preventEmptyInlineTags: "warning",
    requireHrefOnAnchors: "error",
    requireButtonText: "error",
    requireIframeTitle: "error",
    requireHtmlLang: "error",
    requireImageInputAlt: "error",
    requireNavLinks: "warning",
    uniqueIds: "error",
    noTabindexGreaterThanZero: "warning",
    preventZemdomuPlaceholders: "warning",
    requireDocumentTitle: "error",
    requireSingleMain: "error",
    ariaValidAttrValue: "error",
    requirePageH1: "off",
    requireKeyboardInteraction: "warning",
    noNestedInteractive: "warning",
    validAriaReferences: "warning",
    requireAriaChecked: "error",
    requireComboboxAriaControls: "error",
    ariaHiddenFocus: "error",
    ariaValidAttr: "error",
    ariaRoles: "error",
    ariaAllowedAttr: "error",
    requireAriaWidgetName: "error",
    validAutocomplete: "error",
    requireDialogName: "error",
    requireHoverKeyboardAccess: "warning",
    requireActiveDescendantFocus: "error",
    requireOpenListboxOptions: "error",
    allowViewportZoom: "error",
    requireAriaParent: "error",
    noUnsupportedListboxControls: "error",
  },
  customRules: [],
};

export function resolveRuleSeverities(options: LinterOptions): Record<string, RuleSeverity> {
  return { ...defaultOptions.rules, ...(options.rules ?? {}) };
}

export function createActiveRules(
  options: LinterOptions = defaultOptions
): Array<{ rule: Rule; severity: RuleSeverity }> {
  const rules = resolveRuleSeverities(options);
  const active: Array<{ rule: Rule; severity: RuleSeverity }> = [];
  for (const name in rules) {
    const severity = rules[name];
    if (severity !== "off" && builtInRules[name]) {
      active.push({ rule: builtInRules[name](options), severity });
    }
  }
  for (const rule of options.customRules ?? defaultOptions.customRules ?? []) {
    active.push({ rule, severity: "error" });
  }
  return active;
}

function buildLineIndex(content: string): number[] {
  const lines = [0];
  for (let i = 0; i < content.length; i++) {
    if (content[i] === "\n") lines.push(i + 1);
  }
  return lines;
}

function locationAt(lineIndex: number[], offset: number): { line: number; column: number } {
  const safeOffset = Math.max(0, offset);
  let low = 0;
  let high = lineIndex.length - 1;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    if (lineIndex[mid] <= safeOffset) low = mid + 1;
    else high = mid - 1;
  }
  const line = Math.max(0, high);
  return { line, column: safeOffset - lineIndex[line] };
}

function attributeNameForResult(result: LintResult): string | undefined {
  if (result.rule === "noTabindexGreaterThanZero") return "tabindex";
  if (result.rule === "uniqueIds") return "id";
  const quotedAria = /ARIA attribute "([^"]+)"/.exec(result.message)?.[1];
  if (quotedAria) return quotedAria;
  const namedAttribute = /\b(alt|href|lang|title) attribute (?:is empty|is invalid)/i.exec(
    result.message
  )?.[1];
  return namedAttribute?.toLowerCase();
}

function attributeOffset(content: string, node: ElementNode, name: string): number | undefined {
  const tagEnd = content.indexOf(">", node.startIndex);
  if (tagEnd === -1) return undefined;
  const openingTag = content.slice(node.startIndex, tagEnd + 1);
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?:^|\\s)(${escaped})(?=\\s|=|/?>)`, "i").exec(openingTag);
  if (!match || match.index === undefined) return undefined;
  return node.startIndex + match.index + match[0].indexOf(match[1]);
}

function withHtmlLocation(
  result: LintResult,
  node: Node,
  content: string,
  lineIndex: number[]
): LintResult {
  let offset = result.offset;
  if (offset === undefined && (result.line !== 0 || result.column !== 0)) {
    offset = (lineIndex[result.line] ?? 0) + result.column;
  }
  if (offset === undefined && node.type === "element") {
    const attribute = attributeNameForResult(result);
    offset = attribute ? attributeOffset(content, node, attribute) : undefined;
  }
  if (offset === undefined) offset = node.startIndex;
  return { ...result, ...locationAt(lineIndex, offset), offset };
}

function withJsxOffset(
  result: LintResult,
  path: NodePath<t.JSXElement>,
  lineIndex: number[]
): LintResult {
  const attributeName = attributeNameForResult(result);
  const attributeOffset = attributeName
    ? path.node.openingElement.attributes.find(
        (attribute): attribute is t.JSXAttribute =>
          t.isJSXAttribute(attribute) &&
          t.isJSXIdentifier(attribute.name) &&
          attribute.name.name.toLowerCase() === attributeName.toLowerCase()
      )?.start
    : undefined;
  const openingLoc = path.node.openingElement.loc?.start;
  const hasExplicitLocation =
    result.line !== 0 ||
    result.column !== 0 ||
    (openingLoc?.line === 1 && openingLoc.column === 0);
  const locationOffset = hasExplicitLocation
    ? (lineIndex[result.line] ?? 0) + result.column
    : undefined;
  const offset =
    result.offset ??
    attributeOffset ??
    locationOffset ??
    path.node.openingElement.start ??
    path.node.start ??
    (openingLoc ? (lineIndex[openingLoc.line - 1] ?? 0) + openingLoc.column : undefined);
  return offset === null || offset === undefined
    ? result
    : { ...result, ...locationAt(lineIndex, offset), offset };
}

type InlineDirective = {
  action: "disable" | "enable" | "disable-next";
  rules: Set<string> | null;
  offset: number;
  endOffset: number;
  line: number;
  targetLine?: number;
};

type SourceComment = { text: string; start: number; end: number };

function getJsxComments(content: string): SourceComment[] | null {
  try {
    const ast = parseJs(content, {
      sourceType: "module",
      plugins: ["typescript", "jsx"],
      errorRecovery: true,
    }) as t.File & { comments?: Array<{ value: string; start?: number | null; end?: number | null }> };
    return (ast.comments ?? []).flatMap((comment) => {
      const start = comment.start;
      const end = comment.end;
      if (start === null || start === undefined || end === null || end === undefined) {
        return [];
      }
      if (content[start - 1] !== "{" || content[end] !== "}") return [];
      return [{ text: comment.value, start: start - 1, end: end + 1 }];
    });
  } catch {
    return null;
  }
}

// Comment-looking text in attributes and raw-text elements is not a directive.
function htmlCommentTagEnd(content: string, start: number): number {
  let quote: string | null = null;
  for (let index = start; index < content.length; index += 1) {
    const char = content[index];
    if (quote) {
      if (char === quote) quote = null;
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === ">") {
      return index + 1;
    }
  }
  return content.length;
}

type HtmlCommentNamespace = "html" | "svg" | "math";
type HtmlCommentTag = { name: string; closing: boolean; end: number; selfClosing: boolean; encoding?: string; hasFontBreakoutAttribute?: boolean };

function readHtmlCommentTag(content: string, start: number): HtmlCommentTag | null {
  const match = /^<(\/?)\s*([\w:-]+)(?=[\t\n\f\r />])/.exec(content.slice(start));
  if (!match) return null;
  const end = htmlCommentTagEnd(content, start);
  const tag: HtmlCommentTag = { name: match[2].toLowerCase(), closing: Boolean(match[1]), end, selfClosing: false };
  const attrs = content.slice(start + match[0].length, end - 1);
  const attribute = /([^\t\n\f\r />=]+)(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:"([^"]*)"|'([^']*)'|([^\t\n\f\r >]+)))?/y;
  let offset = 0;
  while (offset < attrs.length) {
    while (offset < attrs.length && /[\t\n\f\r ]/.test(attrs[offset])) offset += 1;
    if (offset === attrs.length) break;
    if (attrs[offset] === "/" && offset === attrs.length - 1) {
      tag.selfClosing = true;
      break;
    }
    attribute.lastIndex = offset;
    const attr = attribute.exec(attrs);
    if (!attr) { offset += 1; continue; }
    if (["color", "face", "size"].includes(attr[1].toLowerCase())) tag.hasFontBreakoutAttribute = true;
    if (attr[1].toLowerCase() === "encoding" && tag.encoding === undefined) {
      tag.encoding = (attr[2] ?? attr[3] ?? attr[4] ?? "").toLowerCase();
    }
    offset = attribute.lastIndex;
  }
  return tag;
}

function getHtmlComments(content: string): SourceComment[] {
  const comments: SourceComment[] = [];
  const stack: Array<{ name: string; namespace: HtmlCommentNamespace; childrenNamespace: HtmlCommentNamespace }> = [];
  const positions = new Map<string, number[]>();
  const voidHtml = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
  const rawHtml = new Set(["script", "style", "textarea", "title", "xmp", "iframe", "noembed", "noframes"]);
  const mathText = new Set(["mi", "mo", "mn", "ms", "mtext"]);
  const foreignBreakout = new Set(["b", "big", "blockquote", "body", "br", "center", "code", "dd", "div", "dl", "dt", "em", "embed", "h1", "h2", "h3", "h4", "h5", "h6", "head", "hr", "i", "img", "li", "listing", "menu", "meta", "nobr", "ol", "p", "pre", "ruby", "s", "small", "span", "strong", "strike", "sub", "sup", "table", "tt", "u", "ul", "var"]);
  const popElement = () => {
    const removed = stack.pop()!;
    const entries = positions.get(removed.name)!;
    entries.pop();
    if (!entries.length) positions.delete(removed.name);
  };
  let index = 0;
  while (index < content.length) {
    if (content.startsWith("<!--", index)) {
      const close = content.indexOf("-->", index + 4);
      const end = close === -1 ? content.length : close + 3;
      comments.push({ text: content.slice(index + 4, close === -1 ? content.length : close), start: index, end });
      index = end;
      continue;
    }
    if (content[index] !== "<") { index += 1; continue; }
    const tag = readHtmlCommentTag(content, index);
    // A stray less-than sign is text, not the start of a tag or attribute.
    if (!tag) { index += 1; continue; }
    // Foreign-content HTML breakout tags must restore HTML raw-text handling.
    if (stack[stack.length - 1]?.childrenNamespace !== "html" &&
        (tag.closing ? ["br", "p"].includes(tag.name) : foreignBreakout.has(tag.name) || (tag.name === "font" && tag.hasFontBreakoutAttribute))) {
      while (stack.length && stack[stack.length - 1].childrenNamespace !== "html") popElement();
    }
    if (tag.closing) {
      const matches = positions.get(tag.name);
      if (matches?.length) {
        const position = matches[matches.length - 1];
        while (stack.length > position) {
          popElement();
        }
      }
      index = tag.end;
      continue;
    }
    const parent = stack[stack.length - 1];
    let namespace: HtmlCommentNamespace = parent?.childrenNamespace ?? "html";
    if (parent?.namespace === "math" && mathText.has(parent.name) && (tag.name === "mglyph" || tag.name === "malignmark")) namespace = "math";
    if (namespace === "html") {
      if (tag.name === "svg") namespace = "svg";
      else if (tag.name === "math") namespace = "math";
    } else if (parent?.namespace === "math" && parent.name === "annotation-xml" && tag.name === "svg") namespace = "svg";
    // Only HTML elements enter raw-text/RCDATA; a slash does not close HTML textarea/title.
    if (namespace === "html" && rawHtml.has(tag.name)) {
      const closePattern = new RegExp(`</${tag.name}(?=[\\t\\n\\f\\r />])`, "ig");
      closePattern.lastIndex = tag.end;
      const close = closePattern.exec(content);
      index = close ? htmlCommentTagEnd(content, close.index) : content.length;
      continue;
    }
    if (!(namespace !== "html" && tag.selfClosing) && !(namespace === "html" && voidHtml.has(tag.name))) {
      let childrenNamespace = namespace;
      // HTML integration points affect children, not the namespace of the element itself.
      if (namespace === "svg" && ["foreignobject", "desc", "title"].includes(tag.name)) childrenNamespace = "html";
      if (namespace === "math" && (mathText.has(tag.name) || (tag.name === "annotation-xml" && ["text/html", "application/xhtml+xml"].includes(tag.encoding ?? "")))) childrenNamespace = "html";
      const entries = positions.get(tag.name) ?? [];
      entries.push(stack.length);
      positions.set(tag.name, entries);
      stack.push({ name: tag.name, namespace, childrenNamespace });
    }
    index = tag.end;
  }
  return comments;
}

function getSourceComments(content: string): SourceComment[] {
  return getJsxComments(content) ?? getHtmlComments(content);
}

function parseInlineDirectives(content: string, lineIndex: number[]): InlineDirective[] {
  const directives: InlineDirective[] = [];
  const comments = getSourceComments(content);
  const directivePattern = /^\s*zemdomu-(disable-next|disable|enable)\b([\s\S]*?)\s*$/i;
  const masked = content.split("");
  for (const comment of comments) {
    for (let index = comment.start; index < comment.end; index += 1) {
      if (masked[index] !== "\n" && masked[index] !== "\r") masked[index] = " ";
    }
  }
  const maskedLines = masked.join("").split(/\r?\n/);

  for (const comment of comments) {
    const match = directivePattern.exec(comment.text);
    if (!match) continue;
    const action = match[1].toLowerCase() as InlineDirective["action"];
    const rawRules = match[2].trim();
    const rules = rawRules
      ? new Set(rawRules.split(/[\s,]+/).filter(Boolean))
      : null;
    const line = locationAt(lineIndex, comment.start).line;
    let targetLine: number | undefined;
    if (action === "disable-next") {
      const endColumn = locationAt(lineIndex, comment.end).column;
      const restOfLine = maskedLines[line]?.slice(endColumn) ?? "";
      if (restOfLine.trim()) targetLine = line;
      else {
        targetLine = line + 1;
        while (
          targetLine < maskedLines.length &&
          !maskedLines[targetLine].trim()
        ) {
          targetLine += 1;
        }
      }
    }
    directives.push({
      action,
      rules,
      offset: comment.start,
      endOffset: comment.end,
      line,
      targetLine,
    });
  }
  return directives;
}

function ruleMatches(rules: Set<string> | null, rule: string): boolean {
  return rules === null || rules.has(rule) || rules.has("*");
}

export function applyInlineDisableDirectives(
  content: string,
  results: LintResult[]
): LintResult[] {
  if (!content.includes("zemdomu-disable") && !content.includes("zemdomu-enable")) {
    return results;
  }
  const lineIndex = buildLineIndex(content);
  const directives = parseInlineDirectives(content, lineIndex);
  if (!directives.length) return results;

  return results.filter((result) => {
    const offset = result.offset ?? (lineIndex[result.line] ?? 0) + result.column;
    const disabled = new Set<string>();
    const enabledWhileAllDisabled = new Set<string>();
    let disableAll = false;
    for (const directive of directives) {
      if (directive.action === "disable-next") {
        const afterDirective =
          result.line !== directive.line || offset >= directive.endOffset;
        if (
          directive.targetLine === result.line &&
          afterDirective &&
          ruleMatches(directive.rules, result.rule)
        ) {
          return false;
        }
        continue;
      }
      if (directive.offset > offset) break;
      if (directive.action === "disable") {
        if (directive.rules === null || directive.rules.has("*")) {
          disableAll = true;
          enabledWhileAllDisabled.clear();
        } else {
          for (const rule of directive.rules) {
            disabled.add(rule);
            enabledWhileAllDisabled.delete(rule);
          }
        }
      } else if (directive.rules === null || directive.rules.has("*")) {
        disableAll = false;
        disabled.clear();
        enabledWhileAllDisabled.clear();
      } else {
        for (const rule of directive.rules) {
          disabled.delete(rule);
          if (disableAll) enabledWhileAllDisabled.add(rule);
        }
      }
    }
    const isDisabledByAll = disableAll && !enabledWhileAllDisabled.has(result.rule);
    return !(isDisabledByAll || disabled.has(result.rule));
  });
}
/**
 * Lint HTML/JSX/TSX content.
 */
export function lint(
  content: string,
  options: LinterOptions = defaultOptions
): LintResult[] {
  const opts: LinterOptions = {
    rules: { ...defaultOptions.rules, ...(options.rules || {}) },
    customRules: options.customRules ?? defaultOptions.customRules,
    stylesheets: options.stylesheets,
    hoverStylesheets: options.hoverStylesheets,
    filePath: options.filePath,
    forceHtml: options.forceHtml,
    perf: options.perf,
    jsxComponentTemplates: options.jsxComponentTemplates,
    vueAutocompleteTargets: options.vueAutocompleteTargets,
    captureSourceAst: options.captureSourceAst,
  };

  const results: LintResult[] = [];
  const sourceLineIndex = buildLineIndex(content);
  const perf = opts.perf;
  const filePath = opts.filePath;
  const timings: Record<string, number> | undefined = perf && filePath ? {} : undefined;
  const totalStart = timings ? Date.now() : 0;

  function recordRuleTiming(name: string, start: number): void {
    if (!timings) return;
    const key = "rule:" + name;
    timings[key] = (timings[key] ?? 0) + (Date.now() - start);
  }

  function recordTimings(): void {
    if (!perf || !filePath || !timings) return;
    timings.total = Date.now() - totalStart;
    perf.record(filePath, timings);
  }

  // Pair each rule with its severity
  const activeRules = createActiveRules(opts);

  activeRules.forEach(({ rule }) => rule.init && rule.init());

  let ast: t.File | null = null;
  let parseErrors: any[] = [];
  if (!opts.forceHtml) {
    const t0 = timings ? Date.now() : 0;
    try {
      ast = parseJs(content, {
        sourceType: "module",
        plugins: /\bfrom\s*["']lit["']/.test(content) ? ["typescript", "jsx", "decorators-legacy"] : ["typescript", "jsx"],
        errorRecovery: true,
      }) as t.File & { errors?: any[] };
      if (Array.isArray((ast as any).errors)) {
        parseErrors = (ast as any).errors;
      }
    } catch (e) {
      ast = null;
      parseErrors = [e];
    }
    if (timings) timings.parse = Date.now() - t0;
  }

  if (ast) {
    if (!parseErrors.length && !opts.customRules?.length) opts.captureSourceAst?.(ast);
    // Native-wrapper inference applies only to element-level checks. Structural
    // rules and custom visitors retain the original component AST and graph.
    const elementRules = new Set(['requireAltText', 'requireButtonText', 'requireLabelForFormControls',
      'requireIframeTitle', 'requireImageInputAlt', 'requireLinkText', 'requireHrefOnAnchors',
      'ariaValidAttrValue', 'noTabindexGreaterThanZero', 'requireKeyboardInteraction', 'noNestedInteractive',
      'requireAriaChecked', 'ariaHiddenFocus', 'ariaValidAttr', 'ariaRoles', 'ariaAllowedAttr', 'requireAriaWidgetName',
      'validAutocomplete', 'requireDialogName', 'requireActiveDescendantFocus', 'requireOpenListboxOptions', 'allowViewportZoom',
      'requireAriaParent', 'noUnsupportedListboxControls']);
    const projected = /<[A-Z]/.test(content) ? t.cloneNode(ast, true) : null;
    const resolved = projected && applyJsxComponentTemplates(projected, opts.jsxComponentTemplates ?? new Map());
    const passes = resolved && projected
      ? [{ ast, rules: activeRules.filter(({ rule }) => !elementRules.has(rule.name)) },
        { ast: projected, rules: activeRules.filter(({ rule }) => elementRules.has(rule.name)) }]
      : [{ ast, rules: activeRules }];
    for (const pass of passes) traverse(pass.ast, {
      JSXElement: {
        enter(path) {
          for (const { rule, severity } of pass.rules) {
            if (rule.enterJsx) {
              try {
                const startedAt = timings ? Date.now() : 0;
                const findings = rule.enterJsx(path);
                if (findings.length) {
                  results.push(
                    ...findings.map((r) =>
                        applyRuleCode(
                          withJsxOffset({ ...r, severity }, path, sourceLineIndex)
                        )
                      )
                  );
                }
                recordRuleTiming(rule.name, startedAt);
              } catch (e) {
                console.error(
                  `[ZemDomu] Error in rule ${rule.name} (${
                    opts.filePath ?? "unknown"
                  }):`,
                  e
                );
              }
            }
            // Handle simple custom rules with test/message for JSX
            if (rule.test && rule.message) {
              try {
                const startedAt = timings ? Date.now() : 0;
                if (rule.test(path.node)) {
                  results.push(
                    withJsxOffset(
                      {
                        line: 0,
                        column: 0,
                        message: rule.message,
                        rule: rule.name,
                        severity,
                      },
                      path,
                      sourceLineIndex
                    )
                  );
                }
                recordRuleTiming(rule.name, startedAt);
              } catch (e) {
                console.error(
                  `[ZemDomu] Error in custom rule ${rule.name} (${
                    opts.filePath ?? "unknown"
                  }):`,
                  e
                );
              }
            }
          }
        },
        exit(path) {
          for (const { rule, severity } of pass.rules) {
            if (rule.exitJsx) {
              try {
                const startedAt = timings ? Date.now() : 0;
                const findings = rule.exitJsx(path);
                if (findings.length) {
                  results.push(
                    ...findings.map((r) =>
                        applyRuleCode(
                          withJsxOffset({ ...r, severity }, path, sourceLineIndex)
                        )
                      )
                  );
                }
                recordRuleTiming(rule.name, startedAt);
              } catch (e) {
                console.error(
                  `[ZemDomu] Error in rule ${rule.name} (${
                    opts.filePath ?? "unknown"
                  }):`,
                  e
                );
              }
            }
          }
        },
      },
    });
    activeRules.forEach(({ rule, severity }) => {
      if (rule.end) {
        const startedAt = timings ? Date.now() : 0;
        results.push(
          ...rule.end().map((r) => applyRuleCode({ ...r, severity }))
        );
        recordRuleTiming(rule.name, startedAt);
      }
    });
    for (const err of parseErrors) {
      const loc = err.loc
        ? { line: err.loc.line - 1, column: err.loc.column }
        : { line: 0, column: 0 };
      results.push({
        ...loc,
        message: `Parse error: ${err.message}`,
        rule: "parseError",
      });
    }
    recordTimings();
    return applyInlineDisableDirectives(content, results);
  }

  const root = parseHtmlDom(content);
  // If the source contained only comments or whitespace, ignore parse errors
  const onlyComments = root.children.every(
    (n) =>
      n.type === "comment" || (n.type === "text" && n.text.trim() === "")
  );
  if (onlyComments) {
    parseErrors = [];
  }
  const lineIndex = sourceLineIndex;
  activeRules.forEach(({ rule }) => {
    if (rule.setHtmlContext) {
      try {
        rule.setHtmlContext({ content, lineIndex, filePath: opts.filePath, root });
      } catch (e) {
        console.error(
          `[ZemDomu] Error in rule ${rule.name} (${
            opts.filePath ?? "unknown"
          }):`,
          e
        );
      }
    }
  });
  const walk = (node: Node) => {
    for (const { rule, severity } of activeRules) {
      if (rule.enterHtml) {
        try {
          const startedAt = timings ? Date.now() : 0;
          const findings = rule.enterHtml(node);
          if (findings.length) {
            results.push(
              ...findings.map((r) =>
                  applyRuleCode(
                    withHtmlLocation({ ...r, severity }, node, content, lineIndex)
                  )
                )
            );
          }
          recordRuleTiming(rule.name, startedAt);
        } catch (e) {
          console.error(
            `[ZemDomu] Error in rule ${rule.name} (${
              opts.filePath ?? "unknown"
            }):`,
            e
          );
        }
      }
      // Handle simple custom rules with test/message
      if (rule.test && rule.message) {
        try {
          const startedAt = timings ? Date.now() : 0;
          if (rule.test(node)) {
            results.push(
              withHtmlLocation(
                {
                  line: 0,
                  column: 0,
                  message: rule.message,
                  rule: rule.name,
                  severity,
                },
                node,
                content,
                lineIndex
              )
            );
          }
          recordRuleTiming(rule.name, startedAt);
        } catch (e) {
          console.error(
            `[ZemDomu] Error in custom rule ${rule.name} (${
              opts.filePath ?? "unknown"
            }):`,
            e
          );
        }
      }
    }
    if ((node as ElementNode).children) {
      for (const child of (node as ElementNode).children) {
        walk(child);
      }
    }
    for (const { rule, severity } of activeRules) {
      if (rule.exitHtml) {
        try {
          const startedAt = timings ? Date.now() : 0;
          const findings = rule.exitHtml(node);
          if (findings.length) {
            results.push(
              ...findings.map((r) =>
                  applyRuleCode(
                    withHtmlLocation({ ...r, severity }, node, content, lineIndex)
                  )
                )
            );
          }
          recordRuleTiming(rule.name, startedAt);
        } catch (e) {
          console.error(
            `[ZemDomu] Error in rule ${rule.name} (${
              opts.filePath ?? "unknown"
            }):`,
            e
          );
        }
      }
    }
  };
  walk(root);
  activeRules.forEach(({ rule, severity }) => {
    if (rule.end) {
      const startedAt = timings ? Date.now() : 0;
      results.push(
        ...rule.end().map((r) => {
          const located = r.offset === undefined
            ? { ...r, severity }
            : { ...r, ...locationAt(lineIndex, r.offset), severity };
          return applyRuleCode(located);
        })
      );
      recordRuleTiming(rule.name, startedAt);
    }
  });

  for (const err of parseErrors) {
    const loc = err.loc ? { line: err.loc.line - 1, column: err.loc.column } : { line: 0, column: 0 };
    results.push({
      ...loc,
      message: `Parse error: ${err.message}`,
      rule: "parseError",
    });
  }
  recordTimings();
  return applyInlineDisableDirectives(content, results);
}
