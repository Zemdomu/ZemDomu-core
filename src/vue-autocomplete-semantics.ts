import { parse as parseScript } from "@babel/parser";
import traverse from "@babel/traverse";
import * as t from "@babel/types";
import * as fs from "fs/promises";
import path from "path";
import { ComponentPathResolver } from "./component-path-resolver";
import { isKnownNativeTag, owns, vueBindingExpression } from "./element-evidence";
import { isAutocompleteControl } from "./rules/validAutocomplete";
import { matchesHtmlOpeningTag } from "./rules/aria-widget-evidence";
import { parse as parseHtml } from "./simpleHtmlParser";
import type { ElementNode } from "./simpleHtmlParser";
import { findTsConfig } from "./utils/typescript-runtime";
import { extractVueScripts, extractVueTemplate, isHtmlVueTemplate } from "./utils/vue-sfc";

export interface VueAutocompleteTarget {
  tag: string;
  type?: string;
  forwardsType: boolean;
}

function setupAst(source: string): t.File | undefined {
  const setup = extractVueScripts(source).find(script => owns(script.attrs, "setup") && !owns(script.attrs, "src"));
  if (!setup) return;
  return parseScript(setup.content, { sourceType: "module", plugins: ["typescript"] });
}

function propNames(macro: t.CallExpression, statements: t.Program["body"]): ReadonlySet<string> {
  const argument = macro.arguments[0];
  if (t.isArrayExpression(argument)) {
    return new Set(argument.elements.flatMap(element => t.isStringLiteral(element) ? [element.value] : []));
  }
  if (t.isObjectExpression(argument)) {
    return new Set(argument.properties.flatMap(property => t.isObjectProperty(property) && !property.computed
      ? t.isIdentifier(property.key) ? [property.key.name] : t.isStringLiteral(property.key) ? [property.key.value] : []
      : []));
  }
  const type = t.isTSTypeParameterInstantiation(macro.typeParameters) ? macro.typeParameters.params[0] : undefined;
  let members = t.isTSTypeLiteral(type) ? type.members : [];
  if (t.isTSTypeReference(type) && t.isIdentifier(type.typeName)) {
    const name = type.typeName.name;
    for (const statement of statements) {
      if (t.isTSInterfaceDeclaration(statement) && statement.id.name === name) members.push(...statement.body.body);
      if (t.isTSTypeAliasDeclaration(statement) && statement.id.name === name && t.isTSTypeLiteral(statement.typeAnnotation)) {
        members.push(...statement.typeAnnotation.members);
      }
    }
  }
  return new Set(members.flatMap(member => t.isTSPropertySignature(member) && !member.computed
    ? t.isIdentifier(member.key) ? [member.key.name] : t.isStringLiteral(member.key) ? [member.key.value] : []
    : []));
}

function forwardedProps(ast: t.File): ReadonlySet<string> {
  const forwarded = new Set<string>();
  traverse(ast, {
    CallExpression(call) {
      if (!t.isIdentifier(call.node.callee, { name: "defineProps" }) || call.scope.hasBinding("defineProps")) return;
      const parent = call.parentPath;
      const assignment = parent.isCallExpression() && t.isIdentifier(parent.node.callee, { name: "withDefaults" })
        && parent.node.arguments[0] === call.node ? parent.parentPath : parent;
      const statement = assignment.isVariableDeclarator() ? assignment.parentPath : assignment;
      if (!statement?.isStatement() || !statement.parentPath?.isProgram()) return;
      for (const name of propNames(call.node, ast.program.body)) {
        // A setup binding with this name may override the template's bare prop reference.
        if (!call.scope.hasBinding(name)) forwarded.add(name);
      }
    },
  });
  return forwarded;
}

function forwards(node: ElementNode, name: string, props: ReadonlySet<string>): boolean {
  if (!props.has(name) || owns(node.attrs, name)) return false;
  const names = Object.keys(node.attrs);
  const binding = names.findIndex(key => key === `:${name}` || key === `v-bind:${name}`);
  return binding >= 0
    && t.isIdentifier(vueBindingExpression(node.attrs, name), { name })
    && !names.slice(binding + 1).some(key => /^(?:v-bind(?::(?:\[|$)|$)|:(?:\[|$))/.test(key));
}

function wrappedTarget(source: string): VueAutocompleteTarget | undefined {
  const template = extractVueTemplate(source);
  const ast = setupAst(source);
  if (!isHtmlVueTemplate(template) || !ast) return;
  const markup = template.content;
  const props = forwardedProps(ast);
  if (!props.has("autocomplete")) return;
  function find(node: ElementNode): VueAutocompleteTarget | undefined {
    if (node.tagName !== "root" && (!matchesHtmlOpeningTag(node, markup, true)
      || !isKnownNativeTag(node.tagName)
      || owns(node.attrs, "is")
      || Object.keys(node.attrs).some(name => /^(?:v-(?:if|else|else-if|for|pre|slot)(?::|$)|#)/.test(name)))) return;
    if (isAutocompleteControl(node.tagName) && forwards(node, "autocomplete", props)) {
      return { tag: node.tagName, type: node.attrs.type, forwardsType: forwards(node, "type", props) };
    }
    for (const child of node.children) {
      if (child.type !== "element") continue;
      const target = find(child);
      if (target) return target;
    }
  }
  return find(parseHtml(markup));
}

const kebabCase = (name: string) => name.replace(/\B([A-Z])/g, "-$1").toLowerCase();
const withinRoot = (root: string, file: string) => {
  const relative = path.relative(root, file);
  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
};

/** Infer direct setup imports whose props reach a native control or a slot's fallback. */
export async function loadVueAutocompleteTargets(
  filePath: string, source: string, template: string, rootDir: string,
): Promise<Map<number, VueAutocompleteTarget>> {
  const targets = new Map<number, VueAutocompleteTarget>();
  try {
    const ast = setupAst(source);
    if (!ast) return targets;
    const imports = new Map<string, string>();
    for (const statement of ast.program.body) {
      if (!t.isImportDeclaration(statement, { importKind: "value" }) || !statement.source.value.endsWith(".vue")) continue;
      const specifier = statement.specifiers.find(spec => t.isImportDefaultSpecifier(spec));
      if (specifier) {
        imports.set(specifier.local.name, statement.source.value);
        imports.set(kebabCase(specifier.local.name), statement.source.value);
      }
    }
    if (imports.size === 0) return targets;
    const config = findTsConfig(path.dirname(filePath));
    const realRoot = await fs.realpath(rootDir);
    const resolver = new ComponentPathResolver(config && withinRoot(rootDir, config) ? path.dirname(config) : rootDir);
    const contracts = new Map<string, VueAutocompleteTarget | undefined>();
    async function visit(node: ElementNode): Promise<void> {
      if (owns(node.attrs, "v-pre")) return;
      if ((owns(node.attrs, "autocomplete") || owns(node.attrs, ":autocomplete") || owns(node.attrs, "v-bind:autocomplete"))
        && node.children.every(child => child.type === "comment" || (child.type === "text" && child.text.trim() === ""))) {
        const openingName = template.slice(node.startIndex + 1, node.startIndex + 1 + node.tagName.length);
        const specifier = isKnownNativeTag(openingName) ? undefined : imports.get(openingName);
        if (specifier && !contracts.has(specifier)) {
          let contract: VueAutocompleteTarget | undefined;
          try {
            const resolved = await resolver.resolve(specifier, filePath);
            if (resolved && withinRoot(realRoot, await fs.realpath(resolved))) {
              contract = wrappedTarget(await fs.readFile(resolved, "utf8"));
            }
          } catch { /* An unresolved or unsupported wrapper cannot prove forwarding. */ }
          contracts.set(specifier, contract);
        }
        const contract = specifier ? contracts.get(specifier) : undefined;
        if (contract) targets.set(node.startIndex, contract);
      }
      for (const child of node.children) if (child.type === "element") await visit(child);
    }
    await visit(parseHtml(template));
  } catch { /* A script the parser cannot handle leaves the imports unknown. */ }
  return targets;
}
