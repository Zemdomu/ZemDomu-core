import * as t from '@babel/types';
import type { NodePath } from '@babel/traverse';
import type { ElementNode } from '../simpleHtmlParser';
import type { Rule, LintResult } from '../linter';
import { concealed, focusableControl, htmlSourceAttributes, interactiveContainer, jsxSourceAttributes, owns } from '../element-evidence';
import { isResolvedPage, isUnconditional, relatedForFact, sourceForFact } from './page-utils';
import { occurrenceKey, pageElementIndex } from './page-element-utils';

const native = (tag: string) => /^[a-z][a-z0-9]*$/.test(tag) && !['slot', 'template', 'component'].includes(tag);
const disabledFieldset = (tag: string, attrs: ReturnType<typeof jsxSourceAttributes>) => tag === 'fieldset' && owns(attrs, 'disabled') && attrs.disabled !== false && attrs.disabled !== null;
const message = (parent: string) => `Focusable control is nested inside <${parent}> interactive content. Separate the controls and verify their keyboard behavior.`;
const rule = 'noNestedInteractive';

export default function noNestedInteractive(): Rule {
  const stack: Array<{ node: ElementNode; hidden: boolean; boundary: boolean }> = [];
  let source = '';
  let vue = false;
  return {
    name: rule,
    setHtmlContext(context) { source = context.content; vue = /\.vue$/i.test(context.filePath ?? ''); },
    enterHtml(node) {
      if (node.type !== 'element') return [];
      const attrs = htmlSourceAttributes(node.attrs);
      const hidden = concealed(attrs) || disabledFieldset(node.tagName, attrs) || node.tagName === 'slot' || (!vue && node.tagName === 'template') || stack[stack.length - 1]?.hidden === true;
      const boundary = !native(node.tagName) || (vue && /^<\s*[A-Z]/.test(source.slice(node.startIndex)));
      let ancestor: ElementNode | undefined;
      if (!hidden && !boundary && focusableControl(node.tagName, attrs)) {
        for (const parent of [...stack].reverse()) {
          if (parent.boundary) break;
          if (interactiveContainer(parent.node.tagName, htmlSourceAttributes(parent.node.attrs))) { ancestor = parent.node; break; }
        }
      }
      stack.push({ node, hidden, boundary: boundary && node.tagName !== 'root' });
      return ancestor ? [{ rule, line: 0, column: 0, message: message(ancestor.tagName) }] : [];
    },
    exitHtml(node) { if (node.type === 'element') stack.pop(); return []; },
    enterJsx(path) {
      const opening = path.node.openingElement;
      if (!t.isJSXIdentifier(opening.name) || !native(opening.name.name)) return [];
      if (!focusableControl(opening.name.name, jsxSourceAttributes(opening))) return [];
      let current: NodePath | null = path.parentPath;
      let ancestor: string | undefined;
      while (current) {
        if (current.isFunction() || current.isJSXAttribute() || current.isCallExpression()) break;
        if (current.isJSXElement()) {
          const parent = current.node.openingElement;
          if (!t.isJSXIdentifier(parent.name) || !native(parent.name.name)) break;
          const attrs = jsxSourceAttributes(parent);
          if (concealed(attrs) || disabledFieldset(parent.name.name, attrs)) return [];
          if (!ancestor && interactiveContainer(parent.name.name, attrs)) ancestor = parent.name.name;
        }
        current = current.parentPath;
      }
      return ancestor ? [{ rule, line: (opening.loc?.start.line ?? 1) - 1, column: opening.loc?.start.column ?? 0, message: message(ancestor) }] : [];
    },
    analyzePage(context): LintResult[] {
      if (!isResolvedPage(context)) return [];
      const index = pageElementIndex(context);
      const results: LintResult[] = [];
      for (const { element, node, attrs } of index.values()) {
        if (!element.ancestryKnown || !isUnconditional(element) || !focusableControl(node.tagName, attrs)) continue;
        const ancestors = element.ancestors.map(ref => index.get(occurrenceKey(ref.renderNodeId, ref.compositionPath)));
        if (ancestors.some(parent => !parent || !isUnconditional(parent.element) || concealed(parent.attrs) || disabledFieldset(parent.node.tagName, parent.attrs))) continue;
        const parent = ancestors.reverse().find(parent => parent && interactiveContainer(parent.node.tagName, parent.attrs));
        if (!parent) continue;
        const source = sourceForFact(element, context);
        if (!source) continue;
        const related = relatedForFact(parent.element, context, 'Containing interactive control');
        results.push({ ...source, rule, message: message(parent.node.tagName), pageEditSafe: false, ...(related ? { related: [related] } : {}) });
      }
      return results;
    },
  };
}
