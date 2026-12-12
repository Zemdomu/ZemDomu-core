import * as fs from "fs/promises";
import { lstatSync } from "fs";
import path from "path";
import type { File as SourceAst } from "@babel/types";
import {
  applyInlineDisableDirectives,
  createActiveRules,
  resolveRuleSeverities,
  lint,
  LintResult,
  LinterOptions,
} from "./linter";
import { ComponentAnalyzer } from "./component-analyzer";
import type { PerformanceRecorder } from "./performance-diagnostics";
import { collectLocalDeps } from "./utils/collectLocalDeps";
import { extractVueTemplate, isHtmlVueTemplate } from "./utils/vue-sfc";
import { applyRuleCode } from "./rule-codes";
import { loadImportedJsxTemplates } from "./jsx-component-semantics";
import { inspectImportedOpenListboxes } from "./rules/jsx-listbox-component-evidence";
import { inspectLitOpenListboxes } from "./rules/lit-listbox-evidence";
import { loadVueAutocompleteTargets } from "./vue-autocomplete-semantics";
import { importedHoverStylesheets, linkedStylesheets } from "./stylesheet-sources";
import type { SemanticGraph } from "./semantic-graph";
import { toZemDomuDiagnostic, type ZemDomuDiagnostic } from "./diagnostics";
import { createPageAwareDiagnostics } from "./contextual-diagnostics";
import {
  composeSemanticPageModel,
  createConfiguredRouteAdapter,
} from "./page-model";
import type {
  SemanticPageConfiguration,
  SemanticPageModel,
  SemanticRouteAdapter,
} from "./page-model";

const FRAMEWORK_HOST_DOCUMENT_RULES = [
  "requireHtmlLang",
  "requireDocumentTitle",
];

/** Only bypass TypeScript when every possible config candidate is absent. */
function mayHaveTsconfig(root: string): boolean {
  try {
    // Delegate unusual spellings to TypeScript's own path normalization.
    if (
      !path.isAbsolute(root) ||
      root !== path.resolve(root) ||
      (process.platform !== "win32" && root.includes("\\"))
    ) {
      return true;
    }
    let directory = root;
    while (true) {
      try {
        // A directory or symlink at the candidate is also a reason to defer
        // to the existing finder rather than interpret it ourselves.
        lstatSync(path.join(directory, "tsconfig.json"));
        return true;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code !== "ENOENT" && code !== "ENOTDIR") return true;
      }
      const parent = path.dirname(directory);
      if (parent === directory) return false;
      directory = parent;
    }
  } catch {
    return true;
  }
}

function isHtmlFile(filePath: string): boolean {
  return /\.(html|htm)$/i.test(filePath);
}

function buildLineIndex(content: string): number[] {
  const lines = [0];
  for (let i = 0; i < content.length; i += 1) {
    if (content[i] === "\n") lines.push(i + 1);
  }
  return lines;
}

function locationAt(lineIndex: number[], offset: number): { line: number; column: number } {
  let low = 0;
  let high = lineIndex.length - 1;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    if (lineIndex[mid] <= offset) low = mid + 1;
    else high = mid - 1;
  }
  const line = Math.max(0, high);
  return { line, column: offset - lineIndex[line] };
}

function rebaseVueResult(
  result: LintResult,
  templateContent: string,
  templateStart: number,
  documentContent: string
): LintResult {
  const templateLines = buildLineIndex(templateContent);
  const relativeOffset = result.offset ??
    (templateLines[result.line] ?? 0) + result.column;
  const offset = templateStart + relativeOffset;
  return { ...result, ...locationAt(buildLineIndex(documentContent), offset), offset };
}

function getHtmlTagAttribute(tag: string, name: string): string | null {
  const match = new RegExp(
    `\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`,
    "i"
  ).exec(tag);
  return match ? match[1] ?? match[2] ?? match[3] ?? "" : null;
}

function hasFrameworkMountPoint(content: string): boolean {
  return /<[a-z][\w:-]*\b(?=[^>]*\bid\s*=\s*["'](?:app|root|app-root|mount|__nuxt|__next|svelte)["'])[^>]*>/i.test(
    content
  );
}

function isFrameworkEntrySrc(src: string): boolean {
  // Preserve suffix handling on the final line without retrying a match at
  // every query/fragment delimiter in an untrusted script URL.
  let suffixStart = src.length;
  for (let i = src.length - 1; i >= 0; i -= 1) {
    const code = src.charCodeAt(i);
    if (code === 10 || code === 13 || code === 0x2028 || code === 0x2029) break;
    if (code === 35 || code === 63) suffixStart = i;
  }
  const normalized = src.slice(0, suffixStart).replace(/\\/g, "/");
  return /(?:^|\/)(?:src\/)?(?:main|index|app)\.(?:[cm]?[jt]sx?|vue)$/i.test(
    normalized
  );
}

function hasFrameworkModuleEntry(content: string): boolean {
  const scriptRe = /<script\b[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = scriptRe.exec(content))) {
    const tag = match[0];
    const type = getHtmlTagAttribute(tag, "type");
    if (!type || type.toLowerCase() !== "module") continue;
    const src = getHtmlTagAttribute(tag, "src");
    if (src && isFrameworkEntrySrc(src)) return true;
  }

  return /<script\b(?=[^>]*\btype\s*=\s*["']?module["']?)[^>]*>[\s\S]*?\b(?:createApp|createRoot|ReactDOM\.render|new\s+Vue)\s*\(/i.test(
    content
  );
}

function isFrameworkHostHtml(content: string): boolean {
  const markup = content.replace(/<!--[\s\S]*?(?:-->|$)/g, "");
  return hasFrameworkMountPoint(markup) && hasFrameworkModuleEntry(markup);
}

function isNextRootLayout(filePath: string, content: string): boolean {
  const normalized = filePath.replace(/\\/g, "/");
  return (
    /(?:^|\/)(?:src\/)?app\/layout\.[cm]?[jt]sx$/i.test(normalized) &&
    /<html\b/i.test(content)
  );
}

function hasNextMetadataExport(content: string): boolean {
  return /export\s+(?:const\s+metadata\b|(?:async\s+)?function\s+generateMetadata\b)/.test(
    content
  );
}

function suppressRules(
  options: ProjectLinterOptions,
  ruleNames: string[]
): ProjectLinterOptions {
  const rules = { ...(options.rules ?? {}) };
  for (const ruleName of ruleNames) {
    rules[ruleName] = "off";
  }
  return { ...options, rules };
}

export interface ProjectLinterOptions extends LinterOptions {
  crossComponentAnalysis?: boolean;
  crossComponentDepth?: number;
  perf?: PerformanceRecorder;
  rootDir?: string;
  pages?: readonly SemanticPageConfiguration[];
  routeAdapters?: readonly SemanticRouteAdapter[];
}

export class ProjectLinter {
  private analyzer: ComponentAnalyzer;
  private opts: ProjectLinterOptions;

  constructor(options: ProjectLinterOptions = {}) {
    this.opts = { ...options, rules: resolveRuleSeverities(options) };
    this.analyzer = new ComponentAnalyzer(this.opts, options.perf);
  }

  clear(): void {
    this.analyzer = new ComponentAnalyzer(this.opts, this.opts.perf);
  }

  async lintFile(
    filePath: string,
    content?: string
  ): Promise<Map<string, LintResult[]>> {
    if (!content) {
      content = await fs.readFile(filePath, "utf8");
    }

    const ext = path.extname(filePath).toLowerCase();
    const isVue = ext === ".vue";
    const isHtml = isHtmlFile(filePath);
    let lintContent = content;
    let vueTemplateStart: number | undefined;
    if (isVue) {
      const template = extractVueTemplate(content);
      lintContent = isHtmlVueTemplate(template) ? template.content : "";
      vueTemplateStart = isHtmlVueTemplate(template) ? template.start : undefined;
    }

    const frameworkHost = isHtml && isFrameworkHostHtml(content);
    let lintOptions = frameworkHost
      ? suppressRules(this.opts, FRAMEWORK_HOST_DOCUMENT_RULES)
      : this.opts;
    const nextRootLayout = isNextRootLayout(filePath, content);
    if (nextRootLayout) {
      if (hasNextMetadataExport(content)) {
        lintOptions = suppressRules(lintOptions, ["requireDocumentTitle"]);
      }
    }
    let sourceAst: SourceAst | undefined;
    const rawResults = lint(lintContent, {
      ...lintOptions,
      ...(isHtml && (lintOptions.rules?.ariaHiddenFocus !== "off"
        || lintOptions.rules?.requireAriaWidgetName !== "off"
        || lintOptions.rules?.requireDialogName !== "off"
        || lintOptions.rules?.requireActiveDescendantFocus !== "off"
        || lintOptions.rules?.requireAriaParent !== "off"
        || lintOptions.rules?.noUnsupportedListboxControls !== "off"
        || lintOptions.rules?.requireOpenListboxOptions !== "off") ? { stylesheets: [
        ...(lintOptions.stylesheets ?? []),
        ...await linkedStylesheets(content, filePath, this.opts.rootDir ?? process.cwd()),
      ] } : {}),
      ...(!isHtml && !isVue && lintOptions.rules?.requireHoverKeyboardAccess !== "off"
        && /\bon(?:Mouse|Pointer)(?:Enter|Over)\b/.test(content) ? { hoverStylesheets: [
        ...(lintOptions.hoverStylesheets ?? lintOptions.stylesheets ?? []),
        ...await importedHoverStylesheets(content, filePath, this.opts.rootDir ?? process.cwd()),
      ] } : {}),
      ...(!isHtml && !isVue && /<[A-Z]/.test(content) && this.opts.crossComponentAnalysis && this.opts.crossComponentDepth !== 0
        ? { jsxComponentTemplates: await loadImportedJsxTemplates(filePath, content, this.opts.rootDir ?? process.cwd()) }
        : {}),
      ...(isVue && lintOptions.rules?.validAutocomplete !== "off" && /\bautocomplete\b/i.test(lintContent)
        && this.opts.crossComponentAnalysis && this.opts.crossComponentDepth !== 0
        ? { vueAutocompleteTargets: await loadVueAutocompleteTargets(filePath, content, lintContent, this.opts.rootDir ?? process.cwd()) }
        : {}),
      filePath,
      captureSourceAst: ast => { sourceAst = ast; },
      forceHtml: isHtml || isVue || this.opts.forceHtml,
    });
    const listboxSeverity = lintOptions.rules?.requireOpenListboxOptions;
    if (sourceAst && listboxSeverity && listboxSeverity !== "off" && this.opts.crossComponentAnalysis
      && this.opts.crossComponentDepth !== 0) {
      const root = this.opts.rootDir ?? process.cwd();
      const findings = /\bfrom\s*["']lit["']/.test(content) && /<dialog\b|\brole\s*=\s*["']dialog["']/.test(content)
        ? await inspectLitOpenListboxes(sourceAst, content, filePath, root)
        : /\buseState\b/.test(content) && /\bonFocus\b/.test(content)
          ? await inspectImportedOpenListboxes(sourceAst, filePath, root)
          : [];
      rawResults.push(...findings.filter(finding => !rawResults.some(result =>
        result.rule === finding.rule && result.offset === finding.offset))
        .map(finding => applyRuleCode({ ...finding, severity: listboxSeverity })));
    }
    const results = nextRootLayout || frameworkHost
      ? rawResults.filter(
          (result) =>
            result.rule !== "requireSingleMain" ||
            !result.message.startsWith("Document missing <main>")
        )
      : rawResults;
    const resolvedResults = results.map((result) => {
      const rebased = isVue && vueTemplateStart !== undefined
        ? rebaseVueResult(result, lintContent, vueTemplateStart, content)
        : result;
      return rebased.filePath ? rebased : { ...rebased, filePath };
    });
    const byFile = new Map<string, LintResult[]>();
    byFile.set(filePath, [...resolvedResults]);

    const xmlMode = /\.(jsx|tsx)$/.test(filePath) || isVue;
    if (xmlMode) {
      const component = await this.analyzer.analyzeFile(filePath, sourceAst);
      if (component) this.analyzer.registerComponent(component, resolvedResults);

      if (this.opts.crossComponentAnalysis) {
        const cross = this.analyzer.analyzeComponentTree();
        for (const r of cross) {
          if (!r.filePath) continue;
          if (!byFile.has(r.filePath)) byFile.set(r.filePath, []);
          byFile.get(r.filePath)!.push(applyRuleCode(r));
        }
      }
    }

    this.applyListNestingSuppressions(byFile);
    this.applySectionHeadingSuppressions(byFile);
    await this.applyInlineDisableDirectives(byFile, filePath, content);
    return byFile;
  }

  async lintFiles(filePaths: string[]): Promise<Map<string, LintResult[]>> {
    const uniqueTargets = this.resolveTargets(
      filePaths,
      Boolean(this.opts.crossComponentAnalysis)
    );

    const aggregated = new Map<string, LintResult[]>();
    for (const filePath of uniqueTargets) {
      const fileMap = await this.lintFile(filePath);
      for (const [fp, res] of fileMap.entries()) {
        if (!aggregated.has(fp)) aggregated.set(fp, []);
        aggregated.get(fp)!.push(...res);
      }
    }
    this.applyListNestingSuppressions(aggregated);
    this.applySectionHeadingSuppressions(aggregated);
    return aggregated;
  }

  /**
   * Analyze the supplied entries and their supported local dependencies into
   * the public semantic graph without running or changing lint rules.
   */
  async buildSemanticGraph(filePaths: string[]): Promise<SemanticGraph> {
    this.clear();
    const targets = this.resolveTargets(filePaths, true);
    for (const filePath of targets) {
      await this.analyzer.analyzeFile(filePath);
    }
    return this.analyzer.buildSemanticGraph();
  }

  /** Compose configured or adapter-discovered pages from the public graph. */
  async buildPageModel(filePaths: string[]): Promise<SemanticPageModel> {
    const graph = await this.buildSemanticGraph(filePaths);
    return composeSemanticPageModel(graph, this.pageModelAdapters());
  }

  /**
   * Return canonical file and enabled cross-component diagnostics without
   * composing pages, invoking page rules, or adding route/edit context.
   * Uses the same analyzer lifecycle as lintFiles; use lintPageDiagnostics
   * when configured routes or custom page rules should contribute findings.
   */
  async lintFileDiagnostics(filePaths: string[]): Promise<ZemDomuDiagnostic[]> {
    const results = await this.lintFiles(filePaths);
    await this.applyInlineDisableDirectivesForFiles(results);
    return [...results].flatMap(([sourceFile, entries]) =>
      deduplicateResults(entries).map(result =>
        toZemDomuDiagnostic(result, { sourceFile })
      )
    );
  }

  /**
   * Lint a composed page and return canonical diagnostics enriched with page,
   * component-path, related-location, and conservative suggestion context.
   * Existing lintFile/lintFiles return values remain unchanged.
   */
  async lintPageDiagnostics(filePaths: string[]): Promise<ZemDomuDiagnostic[]> {
    const results = await this.lintFiles(filePaths);
    const graph = await this.buildSemanticGraph(filePaths);
    const model = await composeSemanticPageModel(
      graph,
      this.pageModelAdapters()
    );
    const activeRules = createActiveRules(this.opts).filter(
      ({ rule }) => rule.analyzePage && this.opts.crossComponentAnalysis !== false
    );
    activeRules.forEach(({ rule }) => rule.init?.());
    const combined = new Map<string, LintResult[]>();
    for (const [filePath, entries] of results) {
      combined.set(filePath, [...entries]);
    }
    for (const page of model.pages) {
      for (const { rule, severity } of activeRules) {
        const findings = rule.analyzePage?.({ page, graph, fileResults: results }) ?? [];
        for (const finding of findings) {
          if (!finding.filePath) continue;
          if (!hasIncompletePageOccurrence(finding, page.id, graph, model)) {
            removeMatchingFileResult(combined, finding);
          }
          if (finding.pageSuppression) continue;
          const coded = applyRuleCode({ ...finding, pageId: page.id, severity });
          if (!combined.has(finding.filePath)) combined.set(finding.filePath, []);
          combined.get(finding.filePath)!.push(coded);
        }
      }
    }
    await this.applyInlineDisableDirectivesForFiles(combined);
    for (const [filePath, entries] of combined) {
      combined.set(filePath, deduplicateResults(entries));
    }
    return createPageAwareDiagnostics(combined, graph, model);
  }

  private pageModelAdapters(): SemanticRouteAdapter[] {
    const adapters = [
      ...(this.opts.pages?.length
        ? [createConfiguredRouteAdapter(this.opts.pages)]
        : []),
      ...(this.opts.routeAdapters ?? []),
    ];
    return adapters;
  }

  private resolveTargets(
    filePaths: string[],
    includeDependencies: boolean
  ): string[] {
    const root = this.opts.rootDir ?? process.cwd();

    let baseUrl: string | undefined;
    let paths: Record<string, string[]> | undefined;

    if (mayHaveTsconfig(root)) {
      const ts: typeof import("typescript") = require("typescript");
      const configPath = ts.findConfigFile(root, ts.sys.fileExists, "tsconfig.json");
      if (configPath) {
        const cfg = ts.readConfigFile(configPath, ts.sys.readFile).config;
        const cfgDir = path.dirname(configPath);
        baseUrl = cfg?.compilerOptions?.baseUrl
          ? path.resolve(cfgDir, cfg.compilerOptions.baseUrl)
          : undefined;
        paths = cfg?.compilerOptions?.paths;
      }
    }

    const targets = includeDependencies
      ? collectLocalDeps(filePaths, {
          rootDir: root,
          baseUrl,
          paths,
          maxDepth: this.opts.crossComponentDepth,
        })
      : filePaths;

    const uniqueTargets = Array.from(
      new Set(targets.map((p) => path.resolve(p)))
    );
    return uniqueTargets;
  }

  private applyListNestingSuppressions(results: Map<string, LintResult[]>): void {
    if (!this.opts.crossComponentAnalysis) return;
    const rules = this.opts.rules || {};
    if (!rules.enforceListNesting || !hasFinding(results, "enforceListNesting")) return;
    const suppressions = this.analyzer.getListNestingSuppressions();
    if (!suppressions.size) return;
    for (const [filePath, entries] of results.entries()) {
      const suppressSet = suppressions.get(filePath);
      if (!suppressSet || suppressSet.size === 0) continue;
      results.set(
        filePath,
        entries.filter(
          (r) =>
            r.rule !== "enforceListNesting" ||
            !suppressSet.has(`${r.line}:${r.column}`)
        )
      );
    }
  }

  private applySectionHeadingSuppressions(results: Map<string, LintResult[]>): void {
    if (!this.opts.crossComponentAnalysis) return;
    const rules = this.opts.rules || {};
    if (!rules.requireSectionHeading || !hasFinding(results, "requireSectionHeading")) return;
    const suppressions = this.analyzer.getSectionHeadingSuppressions();
    if (!suppressions.size) return;
    for (const [filePath, entries] of results.entries()) {
      const suppressSet = suppressions.get(filePath);
      if (!suppressSet || suppressSet.size === 0) continue;
      results.set(
        filePath,
        entries.filter(
          (r) =>
            r.rule !== "requireSectionHeading" ||
            !suppressSet.has(`${r.line}:${r.column}`)
        )
      );
    }
  }

  private async applyInlineDisableDirectives(
    results: Map<string, LintResult[]>,
    currentFilePath: string,
    currentContent: string
  ): Promise<void> {
    const currentResolved = path.resolve(currentFilePath);
    for (const [resultFilePath, entries] of results.entries()) {
      if (!entries.length) continue;
      let source: string;
      if (path.resolve(resultFilePath) === currentResolved) {
        source = currentContent;
      } else {
        try {
          source = await fs.readFile(resultFilePath, "utf8");
        } catch {
          continue;
        }
      }
      results.set(resultFilePath, applyInlineDisableDirectives(source, entries));
    }
  }

  private async applyInlineDisableDirectivesForFiles(
    results: Map<string, LintResult[]>
  ): Promise<void> {
    for (const [filePath, entries] of results) {
      if (!entries.length) continue;
      try {
        const source = await fs.readFile(filePath, "utf8");
        results.set(filePath, applyInlineDisableDirectives(source, entries));
      } catch {
        // Preserve diagnostics for virtual/in-memory paths that cannot be read.
      }
    }
  }
}

function hasFinding(results: ReadonlyMap<string, readonly LintResult[]>, rule: string): boolean {
  for (const findings of results.values()) {
    if (findings.some((finding) => finding.rule === rule)) return true;
  }
  return false;
}

function deduplicateResults(results: readonly LintResult[]): LintResult[] {
  const unique = new Map<string, LintResult>();
  for (const result of results) {
    const key = [
      result.rule,
      result.filePath ?? "",
      result.line,
      result.column,
      result.message,
      result.pageId ?? "",
      result.pageCompositionPath?.join("/") ?? "",
    ].join("\u0000");
    if (!unique.has(key)) unique.set(key, result);
  }
  return [...unique.values()];
}

function removeMatchingFileResult(
  results: Map<string, LintResult[]>,
  pageResult: LintResult
): void {
  if (!pageResult.filePath) return;
  const target = path.resolve(pageResult.filePath);
  for (const [filePath, entries] of results) {
    if (path.resolve(filePath) !== target) continue;
    results.set(
      filePath,
      entries.filter(
        (entry) =>
          entry.pageId ||
          entry.rule !== pageResult.rule ||
          entry.line !== pageResult.line ||
          entry.column !== pageResult.column
      )
    );
  }
}

function hasIncompletePageOccurrence(
  result: LintResult,
  decidedPageId: string,
  graph: SemanticGraph,
  model: SemanticPageModel
): boolean {
  if (!result.filePath) return false;
  const target = comparableProjectFile(result.filePath);
  const componentIds = new Set(
    graph.components
      .filter((component) => {
        const file = graph.files.find((entry) => entry.id === component.fileId);
        return file && comparableProjectFile(file.path) === target;
      })
      .map((component) => component.id)
  );
  if (!componentIds.size) return false;
  const containsComponent = (tree: SemanticPageModel["pages"][number]["componentTree"]): boolean =>
    Boolean(
      tree &&
        (componentIds.has(tree.componentId) || tree.children.some(containsComponent))
    );
  return model.pages.some(
    (page) =>
      page.id !== decidedPageId &&
      containsComponent(page.componentTree) &&
      (page.route.state === "unknown" ||
        page.rootComponent.state === "unknown" ||
        page.confidence === "unknown" ||
        page.unknowns.length > 0)
  );
}

function comparableProjectFile(filePath: string): string {
  const resolved = path.resolve(filePath);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}
