import type { LintResult, Rule } from '../linter';
import { concealed, owns } from '../element-evidence';
import type { SourceAttributes } from '../element-evidence';
import { explicitWidgetRole } from './aria-widget-evidence';
import { isCompletePage, isUnconditional, sourceForFact } from './page-utils';
import { occurrenceKey, pageElementIndex } from './page-element-utils';

const references = {
  'aria-labelledby': 'label or description target',
  'aria-describedby': 'label or description target',
  'aria-controls': 'controlled element',
  'aria-activedescendant': 'active descendant',
} as const;
type Reference = keyof typeof references;

function isTrue(value: SourceAttributes[string]): boolean {
  return value === true || value === 'true';
}

function widgetReferences(attrs: SourceAttributes): Reference[] {
  if (owns(attrs, 'is') || (owns(attrs, 'role') && attrs.role === undefined)) return [];
  const role = explicitWidgetRole(attrs);
  const result: Reference[] = [];
  if (role === 'tab' ? isTrue(attrs['aria-selected']) : isTrue(attrs['aria-expanded'])) {
    result.push('aria-controls');
  }
  // A collapsed combobox can unmount its list while retaining the last active option.
  if (role !== 'combobox' || isTrue(attrs['aria-expanded'])) result.push('aria-activedescendant');
  return result;
}

function inactive(tag: string, attrs: SourceAttributes): boolean {
  return concealed(attrs) || String(attrs['aria-hidden']).toLowerCase() === 'true'
    || ((tag === 'dialog' || tag === 'details') && (attrs.open == null || attrs.open === false));
}

/** Absence is only meaningful in a configured, closed composition. */
export default function validAriaReferences(): Rule {
  return {
    name: 'validAriaReferences',
    analyzePage(context): LintResult[] {
      if (!isCompletePage(context)) return [];
      const index = pageElementIndex(context);
      const entries = [...index.values()];
      if (!entries.length || entries.some(({ element, node, attrs }) =>
        !element.ancestryKnown || node.hasUnresolvedContent
        || ['template', 'slot'].includes(node.tagName) || node.tagName.includes('-')
        || owns(attrs, '*') || owns(attrs, ':') || owns(attrs, 'v-bind:') || owns(attrs, 'dangerouslysetinnerhtml')
        || (owns(attrs, 'id') && (attrs.id === undefined || /&(?:#\w+|[a-z]+);/i.test(String(attrs.id)))))) return [];
      // Conditional targets count as possible targets; never infer absence from their branch.
      const possibleIds = new Set(entries.flatMap(({ attrs }) => typeof attrs.id === 'string' ? [attrs.id] : []));
      const results: LintResult[] = [];
      for (const { element, node, attrs } of entries) {
        if (!isUnconditional(element)) continue;
        const applicable: Reference[] = ['aria-labelledby', 'aria-describedby'];
        if ((owns(attrs, 'aria-controls') || owns(attrs, 'aria-activedescendant')) && !inactive(node.tagName, attrs)
          && element.ancestors.every(ancestor => {
            const parent = index.get(occurrenceKey(ancestor.renderNodeId, ancestor.compositionPath));
            return parent && !inactive(parent.node.tagName, parent.attrs);
          })) applicable.push(...widgetReferences(attrs));
        for (const name of applicable) {
          const value = attrs[name];
          if (typeof value !== 'string' || !value.trim() || /&(?:#\w+|[a-z]+);/i.test(value)) continue;
          // Active descendant is an ID reference rather than a list of IDs.
          const ids = value.trim().split(/\s+/);
          if (name === 'aria-activedescendant' && ids.length !== 1) continue;
          const missing = [...new Set(ids)].filter(id => !possibleIds.has(id));
          if (!missing.length) continue;
          const source = sourceForFact(element, context);
          if (!source) continue;
          results.push({ ...source, rule: 'validAriaReferences', pageEditSafe: false,
            message: `${name} references missing ${missing.length === 1 ? 'id' : 'ids'} ${missing.map(id => JSON.stringify(id)).join(', ')} in this resolved page. Verify the intended ${references[name]}.` });
        }
      }
      return results;
    },
  };
}
