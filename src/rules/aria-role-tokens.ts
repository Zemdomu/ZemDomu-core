// WAI-ARIA, Digital Publishing WAI-ARIA, and Graphics-ARIA role vocabularies.
const concreteRoles = words(`
  alert alertdialog application article banner blockquote button caption cell
  checkbox code columnheader combobox comment complementary contentinfo definition
  deletion dialog directory document emphasis feed figure form generic grid gridcell
  group heading image img insertion link list listbox listitem log main mark marquee
  math menu menubar menuitem menuitemcheckbox menuitemradio meter navigation none
  note option paragraph presentation progressbar radio radiogroup region row rowgroup
  rowheader scrollbar search searchbox sectionfooter sectionheader separator slider
  spinbutton status strong subscript suggestion superscript switch tab table tablist
  tabpanel term textbox time timer toolbar tooltip tree treegrid treeitem
  doc-abstract doc-acknowledgments doc-afterword doc-appendix doc-backlink
  doc-biblioentry doc-bibliography doc-biblioref doc-chapter doc-colophon doc-conclusion
  doc-cover doc-credit doc-credits doc-dedication doc-endnote doc-endnotes doc-epigraph
  doc-epilogue doc-errata doc-example doc-footnote doc-foreword doc-glossary doc-glossref
  doc-index doc-introduction doc-noteref doc-notice doc-pagebreak doc-pagefooter
  doc-pageheader doc-pagelist doc-part doc-preface doc-prologue doc-pullquote doc-qna
  doc-subtitle doc-tip doc-toc graphics-document graphics-object graphics-symbol
`);
export const abstractRoles = words("command composite input landmark range roletype section sectionhead select structure widget window");

function words(source: string): Set<string> {
  return new Set(source.trim().split(/\s+/));
}

export function ariaRoleTokens(value: string): string[] {
  return value.toLowerCase().split(/[\t\n\f\r ]+/).filter(Boolean);
}

export function firstConcreteAriaRole(value: string): string | undefined {
  return ariaRoleTokens(value).find(token => concreteRoles.has(token));
}
