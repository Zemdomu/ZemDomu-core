import { parse as parseScript } from "@babel/parser";
import { isImportDeclaration } from "@babel/types";
import { readFile, realpath } from "fs/promises";
import path from "path";
import type { ElementNode } from "./simpleHtmlParser";
import { parse } from "./simpleHtmlParser";

const nonDocumentContent = new Set([
  "iframe", "noembed", "noframes", "noscript", "plaintext", "script", "template", "textarea", "title", "xmp",
]);

function documentStyles(root: ElementNode): ElementNode[] {
  const styles: ElementNode[] = [];
  function visit(node: ElementNode): void {
    if (nonDocumentContent.has(node.tagName)) return;
    if (node.tagName === "style" || node.tagName === "link") {
      const attrs = Object.fromEntries(Object.entries(node.attrs).map(([name, value]) => [name.toLowerCase(), value]));
      const type = attrs.type?.trim().toLowerCase();
      if ((!type || type === "text/css") && !("disabled" in attrs)) {
        styles.push({ ...node, attrs });
      }
      return;
    }
    for (const child of node.children) if (child.type === "element") visit(child);
  }
  visit(root);
  return styles;
}

function withMedia(css: string, attrs: Record<string, string>): string {
  const media = attrs.media?.trim();
  return media && media.toLowerCase() !== "all" ? `@media ${media} {\n${css}\n}` : css;
}

export function embeddedStylesheets(root: ElementNode): string[] {
  return documentStyles(root).flatMap(node => {
    if (node.tagName !== "style" || "scoped" in node.attrs || node.children.some(child => child.type !== "text")) return [];
    return [withMedia(node.children.map(child => child.type === "text" ? child.text : "").join(""), node.attrs)];
  });
}

export async function linkedStylesheets(source: string, filePath: string, projectRoot: string): Promise<string[]> {
  if (!/<link\b/i.test(source)) return [];
  const styles = documentStyles(parse(source)).filter(node => {
    if (node.tagName !== "link") return false;
    const rel = node.attrs.rel?.toLowerCase().split(/\s+/);
    return rel?.includes("stylesheet") && !rel.includes("alternate");
  });
  if (!styles.length) return [];
  const unknownStylesheet = '@import "unresolved.css";';
  const root = await realpath(projectRoot).catch(() => undefined);
  if (!root) return [unknownStylesheet];
  return Promise.all(styles.map(async node => {
    const href = node.attrs.href?.trim().split(/[?#]/, 1)[0];
    if (!href || !/^(?!\/)[\w./ -]+\.css$/i.test(href)) return unknownStylesheet;
    try {
      const file = await realpath(path.resolve(path.dirname(filePath), href));
      const relative = path.relative(root, file);
      if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)
        || path.extname(file).toLowerCase() !== ".css") return unknownStylesheet;
      return withMedia(await readFile(file, "utf8"), node.attrs);
    } catch {
      return unknownStylesheet;
    }
  }));
}
/** Direct CSS and plain nested SCSS imports used to prove class-driven hover visibility. */
export async function importedHoverStylesheets(source: string, filePath: string, projectRoot: string): Promise<string[]> {
  if (!/\.(?:css|scss)['"]/.test(source)) return [];
  let imports: string[];
  try {
    const ast = parseScript(source, { sourceType: "module", plugins: ["typescript", "jsx"] });
    imports = ast.program.body.flatMap(node => isImportDeclaration(node) && node.specifiers.length === 0
      && /^\.\.?\/[\w./ -]+\.(?:css|scss)$/.test(node.source.value) ? [node.source.value] : []);
  } catch {
    return [];
  }
  if (!imports.length) return [];
  const unknownStylesheet = '@import "unresolved.css";';
  const root = await realpath(projectRoot).catch(() => undefined);
  if (!root) return [unknownStylesheet];
  return Promise.all([...new Set(imports)].map(async specifier => {
    try {
      const file = await realpath(path.resolve(path.dirname(filePath), specifier));
      const relative = path.relative(root, file);
      if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)
        || !/\.(css|scss)$/.test(file)) return unknownStylesheet;
      const css = await readFile(file, "utf8");
      return file.endsWith(".scss") ? css.replace(/^[\t ]*\/\/[^\r\n]*/gm, "") : css;
    } catch {
      return unknownStylesheet;
    }
  }));
}
