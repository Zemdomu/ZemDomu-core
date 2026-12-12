import { parse } from '@babel/parser';
import traverse from '@babel/traverse';
import * as t from '@babel/types';
import fs from 'fs/promises';
import path from 'path';
import { ComponentPathResolver } from './component-path-resolver';

/** A deliberately small, side-effect-free native wrapper, not arbitrary React execution. */
export interface JsxComponentTemplate {
  root: t.JSXElement;
  props?: string;
  rest?: string;
  fields: Map<string, { property: string; fallback?: t.Expression }>;
  consumed: Set<string>;
  tag: string | { property: string; fallback?: string };
}

function propName(expression: t.Node, template: JsxComponentTemplate): string | undefined {
  if (t.isIdentifier(expression)) return template.fields.get(expression.name)?.property;
  if (t.isMemberExpression(expression) && !expression.computed
    && t.isIdentifier(expression.object, { name: template.props })
    && template.props && t.isIdentifier(expression.property)) return expression.property.name;
  return undefined;
}

function literal(expression: t.Node): boolean {
  return t.isStringLiteral(expression) || t.isNumericLiteral(expression)
    || t.isBooleanLiteral(expression) || t.isNullLiteral(expression);
}

function templateFor(fn: t.FunctionDeclaration | t.ArrowFunctionExpression | t.FunctionExpression): JsxComponentTemplate | undefined {
  if (fn.async || fn.generator || fn.params.length > 1) return;
  const body = fn.body;
  const output = t.isBlockStatement(body)
    ? (body.directives.length === 0 && body.body.length === 1 && t.isReturnStatement(body.body[0])
      ? body.body[0].argument : undefined)
    : body;
  if (!t.isJSXElement(output) || !t.isJSXIdentifier(output.openingElement.name)) return;
  const template: JsxComponentTemplate = {
    root: output, fields: new Map(), consumed: new Set(), tag: output.openingElement.name.name,
  };
  const param = fn.params[0];
  if (t.isIdentifier(param)) template.props = param.name;
  else if (t.isObjectPattern(param)) {
    for (const field of param.properties) {
      if (t.isRestElement(field) && t.isIdentifier(field.argument)) {
        template.rest = field.argument.name;
      } else if (t.isObjectProperty(field) && !field.computed && t.isIdentifier(field.key)) {
        const binding = t.isAssignmentPattern(field.value) ? field.value.left : field.value;
        const fallback = t.isAssignmentPattern(field.value) ? field.value.right : undefined;
        if (!t.isIdentifier(binding) || (fallback && !literal(fallback))) return;
        template.fields.set(binding.name, { property: field.key.name, fallback });
        template.consumed.add(field.key.name);
      } else return;
    }
  } else if (param) return;

  const name = output.openingElement.name.name;
  if (!/^[a-z][a-z0-9]*$/.test(name)) {
    const field = template.fields.get(name);
    // A variable tag is supported only when it is the destructured `as` prop.
    if (field?.property !== 'as' || (field.fallback && !t.isStringLiteral(field.fallback))) return;
    template.tag = { property: 'as', fallback: t.isStringLiteral(field.fallback) ? field.fallback.value : undefined };
  }
  for (const attribute of output.openingElement.attributes) {
    if (t.isJSXSpreadAttribute(attribute)) {
      if (!t.isIdentifier(attribute.argument)
        || ![template.props, template.rest].includes(attribute.argument.name)) return;
    } else if (!t.isJSXIdentifier(attribute.name)) return;
    else if (t.isJSXExpressionContainer(attribute.value)
      && !literal(attribute.value.expression) && !propName(attribute.value.expression, template)) return;
    else if (attribute.value && !t.isStringLiteral(attribute.value) && !t.isJSXExpressionContainer(attribute.value)) return;
  }
  // Nested JSX, calls, computed values, branches and HOCs need a richer contract.
  for (const child of output.children) {
    if (t.isJSXText(child)) continue;
    if (!t.isJSXExpressionContainer(child)
      || (!literal(child.expression) && !propName(child.expression, template))) return;
  }
  return template;
}

function moduleTemplates(ast: t.File): { local: Map<string, JsxComponentTemplate>; exported: Map<string, JsxComponentTemplate> } {
  const local = new Map<string, JsxComponentTemplate>();
  const exported = new Map<string, JsxComponentTemplate>();
  traverse(ast, {
    Program(program) {
      for (const [name, binding] of Object.entries(program.scope.bindings)) {
        if (!binding.constant) continue;
        const node = binding.path.node;
        const fn = t.isFunctionDeclaration(node) ? node
          : t.isVariableDeclarator(node) && binding.kind === 'const'
            && (t.isArrowFunctionExpression(node.init) || t.isFunctionExpression(node.init)) ? node.init : undefined;
        if (fn) {
          const template = templateFor(fn);
          if (template) local.set(name, template);
        }
      }
      program.stop();
    },
  });
  for (const statement of ast.program.body) {
    if (t.isExportDefaultDeclaration(statement)) {
      const declaration = statement.declaration;
      const value = t.isIdentifier(declaration) ? local.get(declaration.name)
        : t.isFunctionDeclaration(declaration) && declaration.id ? local.get(declaration.id.name)
        : t.isFunctionDeclaration(declaration) || t.isArrowFunctionExpression(declaration)
          || t.isFunctionExpression(declaration) ? templateFor(declaration) : undefined;
      if (value) exported.set('default', value);
    }
    if (t.isExportNamedDeclaration(statement) && !statement.source) {
      const declaration = statement.declaration;
      if (t.isFunctionDeclaration(declaration) && declaration.id && local.has(declaration.id.name)) {
        exported.set(declaration.id.name, local.get(declaration.id.name)!);
      }
      if (t.isVariableDeclaration(declaration)) {
        for (const item of declaration.declarations) {
          if (t.isIdentifier(item.id) && local.has(item.id.name)) exported.set(item.id.name, local.get(item.id.name)!);
        }
      }
      for (const specifier of statement.specifiers) {
        if (t.isExportSpecifier(specifier) && t.isIdentifier(specifier.exported) && local.has(specifier.local.name)) {
          exported.set(specifier.exported.name, local.get(specifier.local.name)!);
        }
      }
    }
  }
  return { local, exported };
}

/** Load only direct, resolvable local imports inside this project's root. No code is executed. */
export async function loadImportedJsxTemplates(
  filePath: string, content: string, rootDir: string,
): Promise<Map<string, JsxComponentTemplate>> {
  const templates = new Map<string, JsxComponentTemplate>();
  if (!/<[A-Z]/.test(content)) return templates;
  let ast: t.File;
  try { ast = parse(content, { sourceType: 'module', plugins: ['typescript', 'jsx'] }); }
  catch { return templates; }
  const resolver = new ComponentPathResolver(rootDir);
  for (const statement of ast.program.body) {
    if (!t.isImportDeclaration(statement) || statement.importKind === 'type') continue;
    if (!statement.specifiers.some(specifier => /^[A-Z]/.test(specifier.local.name))) continue;
    const resolved = await resolver.resolve(statement.source.value, filePath);
    if (!resolved || !/\.[jt]sx$/.test(resolved)) continue;
    const relative = path.relative(rootDir, resolved);
    if (relative.startsWith(`..${path.sep}`) || relative === '..' || path.isAbsolute(relative)) continue;
    try {
      const source = await fs.readFile(resolved, 'utf8');
      const exports = moduleTemplates(parse(source, { sourceType: 'module', plugins: ['typescript', 'jsx'] })).exported;
      for (const specifier of statement.specifiers) {
        const imported = t.isImportDefaultSpecifier(specifier) ? 'default'
          : t.isImportSpecifier(specifier) && specifier.importKind !== 'type' && t.isIdentifier(specifier.imported)
            ? specifier.imported.name : undefined;
        const template = imported ? exports.get(imported) : undefined;
        if (template) templates.set(specifier.local.name, template);
      }
    } catch { /* Unreadable or unsupported modules remain unknown. */ }
  }
  return templates;
}

function projectNode<T extends t.Node>(node: T, opening: t.JSXOpeningElement): T {
  const copy = t.cloneNode(node, true);
  t.traverseFast(copy, child => { child.loc = opening.loc; child.start = opening.start; child.end = opening.end; });
  return copy;
}

/** Resolve native semantics on an analysis AST while preserving the caller's source offsets. */
export function applyJsxComponentTemplates(ast: t.File, imported: ReadonlyMap<string, JsxComponentTemplate>): number {
  const local = moduleTemplates(ast).local;
  if (!local.size && !imported.size) return 0;
  let resolved = 0;
  traverse(ast, {
    JSXElement: {
      exit(element) {
        const opening = element.node.openingElement;
        if (!t.isJSXIdentifier(opening.name) || !/^[A-Z]/.test(opening.name.name)) return;
        const name = opening.name.name;
        const binding = element.scope.getBinding(name);
        if (!binding?.constant || !binding.scope.path.isProgram()) return;
        const template = binding.path.isImportSpecifier() || binding.path.isImportDefaultSpecifier()
          ? imported.get(name) : local.get(name);
        if (!template || opening.attributes.some(attribute => t.isJSXSpreadAttribute(attribute))) return;
        const incoming = new Map<string, t.JSXAttribute>();
        for (const attribute of opening.attributes) {
          if (!t.isJSXAttribute(attribute) || !t.isJSXIdentifier(attribute.name)) return;
          incoming.set(attribute.name.name, attribute);
        }
        let tag: string | undefined;
        if (typeof template.tag === 'string') tag = template.tag;
        else {
          const value = incoming.get(template.tag.property)?.value;
          tag = t.isStringLiteral(value) ? value.value
            : t.isJSXExpressionContainer(value) && t.isStringLiteral(value.expression) ? value.expression.value
              : value === undefined ? template.tag.fallback : undefined;
        }
        if (!tag || !/^[a-z][a-z0-9]*$/.test(tag)) return;
        const attributes = new Map<string, t.JSXAttribute>();
        const propertyValue = (property: string): t.JSXAttribute['value'] | undefined => {
          if (incoming.has(property)) return incoming.get(property)!.value;
          const field = [...template.fields.values()].find(field => field.property === property);
          return field?.fallback ? t.jsxExpressionContainer(projectNode(field.fallback, opening)) : undefined;
        };
        for (const attribute of template.root.openingElement.attributes) {
          if (t.isJSXSpreadAttribute(attribute)) {
            const rest = t.isIdentifier(attribute.argument, { name: template.rest });
            for (const [key, value] of incoming) {
              if (!rest || !template.consumed.has(key)) attributes.set(key, t.cloneNode(value, true));
            }
          } else if (t.isJSXIdentifier(attribute.name)) {
            const copy = projectNode(attribute, opening);
            const expression = t.isJSXExpressionContainer(attribute.value) ? attribute.value.expression : undefined;
            const property = expression ? propName(expression, template) : undefined;
            if (property) {
              const value = propertyValue(property);
              if (value === undefined) { attributes.delete(attribute.name.name); continue; }
              copy.value = value === null ? null : t.cloneNode(value, true);
            }
            attributes.set(attribute.name.name, copy);
          }
        }
        const templateChildren = template.root.children;
        const suppliedChildren = element.node.children.length ? element.node.children
          : t.isStringLiteral(incoming.get('children')?.value)
            ? [t.jsxExpressionContainer(t.cloneNode(incoming.get('children')!.value as t.StringLiteral))]
            : t.isJSXExpressionContainer(incoming.get('children')?.value)
              ? [t.cloneNode(incoming.get('children')!.value as t.JSXExpressionContainer, true)] : [];
        const spreadsProps = template.root.openingElement.attributes.some(attribute => t.isJSXSpreadAttribute(attribute)
          && t.isIdentifier(attribute.argument) && [template.props, template.rest].includes(attribute.argument.name));
        const children = templateChildren.flatMap(child => {
          const property = t.isJSXExpressionContainer(child) ? propName(child.expression, template) : undefined;
          if (property === 'children' && suppliedChildren.length) return suppliedChildren.map(child => t.cloneNode(child, true));
          if (property) {
            const value = propertyValue(property);
            if (t.isStringLiteral(value)) return [t.jsxExpressionContainer(t.cloneNode(value))];
            if (t.isJSXExpressionContainer(value)) return [t.cloneNode(value, true)];
            return [];
          }
          return [projectNode(child, opening)];
        });
        const hasTemplateContent = templateChildren.some(child => !t.isJSXText(child) || child.value.trim());
        element.node.children = hasTemplateContent ? children
          : spreadsProps && !template.consumed.has('children') ? suppliedChildren : [];
        opening.name = t.jsxIdentifier(tag);
        opening.attributes = [...attributes.values()];
        if (element.node.closingElement) element.node.closingElement.name = t.jsxIdentifier(tag);
        resolved += 1;
      },
    },
  });
  return resolved;
}
