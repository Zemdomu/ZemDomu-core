import type { PageRuleContext } from '../linter';
import type { SemanticPageElement } from '../page-model';
import type { SemanticNativeElementNode } from '../semantic-graph';
import type { SourceAttributes } from '../element-evidence';

export const occurrenceKey = (id: string, path: readonly string[] = []) => JSON.stringify([id, path]);
export function pageElementIndex(context: PageRuleContext) {
  const nodes = new Map(context.graph.renderNodes.flatMap(node => node.kind === 'native-element' ? [[node.id, node] as const] : []));
  return new Map((context.page.elements ?? []).flatMap(element => {
    const node = nodes.get(element.renderNodeId);
    if (!node) return [];
    const attrs: SourceAttributes = Object.fromEntries(node.attributes.map(attr => [attr.name, attr.value.state === 'known' ? attr.value.value : undefined]));
    return [[occurrenceKey(element.renderNodeId, element.compositionPath), { element, node, attrs }] as const];
  }));
}
export type PageElementEvidence = { element: SemanticPageElement; node: SemanticNativeElementNode; attrs: SourceAttributes };
