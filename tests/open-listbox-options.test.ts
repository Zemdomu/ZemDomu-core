import assert from "node:assert/strict";
import { lint, RULE_CODES } from "../src";

const rule = "requireOpenListboxOptions";
const html = (source: string) => lint(source, { filePath: "fixture.html", forceHtml: true }).filter(result => result.rule === rule);
const jsx = (source: string) => lint(source, { filePath: "fixture.tsx" }).filter(result => result.rule === rule);
const unsupportedControls = (source: string) => lint(source, { filePath: "fixture.html", forceHtml: true })
  .filter(result => result.rule === "noUnsupportedListboxControls");

describe("open listbox options", () => {
  // Reduced from SearchBar.svelte, SearchFilters.svelte, and SearchHistorySection.svelte
  // in Immich at 257be695f5b6cdb88fddf3c3ad13cada6c53df15. The popup is mounted
  // in both states. With no matching history, it only contains search controls.
  const filters = "<div><button>Type</button><button>People</button><button>Advanced filters</button><button>Search</button></div>";
  const immich = (open: boolean, history = "", filtersInside = true) => `
    <input role="combobox" aria-label="Search" aria-controls="search-filters"
      aria-autocomplete="list" aria-expanded="${open}">
    <div id="search-filters" role="listbox">
      ${open ? `<div><div id="history-section">${history}</div>
        ${filtersInside ? filters : ""}
      </div>` : ""}
    </div>
    ${open && !filtersInside ? filters : ""}`;

  it("reports Immich's empty open search popup at the listbox", () => {
    const source = immich(true);
    assert.deepEqual(html(source).map(({ code, offset, severity }) => ({ code, offset, severity })), [{
      code: RULE_CODES.requireOpenListboxOptions,
      offset: source.indexOf('<div id="search-filters"'),
      severity: "error",
    }]);
  });

  it("accepts Immich's closed popup and open popup with a search history option", () => {
    assert.deepEqual(html(immich(false)), []);
    assert.deepEqual(html(immich(true, '<div><button role="option" aria-selected="false">Cats</button></div>')), []);
  });

  it("reports Immich's filter buttons even when the open listbox has matching history", () => {
    const history = '<div><div role="option" aria-selected="true">Cats</div></div>';
    const source = immich(true, history);
    const [finding, ...remaining] = unsupportedControls(source);
    assert.deepEqual(html(source), []);
    assert.equal(remaining.length, 0);
    assert.equal(finding?.code, "ZMD040");
    assert.equal(finding.severity, "error");
    assert.equal(finding.offset, source.indexOf('<div id="search-filters"'));
    assert.deepEqual(unsupportedControls(immich(true, history, false)), []);
    assert.deepEqual(unsupportedControls(source.replace('aria-expanded="true"', 'aria-expanded="false"')), []);
  });

  it("follows a shared JSX popup ID and expansion condition for independent controls", () => {
    const source = `import { useId } from "react";
      export default function Search({ open }) {
        const id = useId();
        return <main>
          <input role="combobox" aria-controls={id} aria-expanded={open} />
          {open && <div role="listbox" id={id}><button>Filters</button></div>}
        </main>;
      }`;
    const check = (markup: string) => lint(markup, { filePath: "fixture.tsx" }).filter(result => result.code === "ZMD040");
    const [finding, ...remaining] = check(source);
    assert.equal(remaining.length, 0);
    assert.equal(finding?.offset, source.indexOf('<div role="listbox"'));
    assert.deepEqual(check(source.replace("{open &&", "{!open &&")), []);
  });

  it("respects separately owned controls and presentation within options", () => {
    assert.deepEqual(unsupportedControls(`<main aria-owns="filters"><div role="listbox">
      <div role="option">Cats</div><button id="filters">Filter</button>
    </div></main>`), []);
    assert.deepEqual(unsupportedControls(`<div role="listbox">
      <div role="option"><a href="/cat">Cats</a></div>
    </div>`), []);
  });

  // Reduced from the rendered picker at Home Assistant frontend
  // ee8ae2a2efa7bfce78b6607532e6532224252d59. The picker opens a dialog with a
  // search input and a selectable list. An unmatched query renders a presentation row.
  const homeAssistant = (rows = '<div role="presentation">No matching items found</div>') => `
    <button>Device action</button>
    <div role="dialog" aria-modal="true" aria-label="Select option">
      <input type="search" aria-label="Search">
      <div role="listbox">${rows}</div>
      <div role="status">Search results</div>
    </div>`;

  it("reports Home Assistant's no-results listbox inside the exposed picker dialog", () => {
    const source = homeAssistant();
    const [finding, ...remaining] = html(source);
    assert.equal(remaining.length, 0);
    assert.equal(finding?.code, "ZMD037");
    assert.equal(finding.offset, source.indexOf('<div role="listbox">'));
    assert.match(finding.message, /Open dialog/);
    assert.deepEqual(html(homeAssistant('<div role="option" aria-selected="false">Turn on light</div>')), []);
  });

  it("requires dialog exposure through native HTML, ARIA, and Vue markup", () => {
    const box = '<div role="listbox">No matches</div>';
    assert.equal(html(`<dialog open>${box}</dialog>`).length, 1);
    assert.equal(html(`<div role="dialog">${box}</div>`).length, 1);
    const vue = (source: string) => lint(source, { filePath: "fixture.vue", forceHtml: true }).filter(result => result.rule === rule);
    assert.equal(vue(`<dialog :open="true">${box}</dialog>`).length, 1);
    assert.deepEqual(vue(`<dialog :open="shown">${box}</dialog>`), []);
    assert.deepEqual(vue(`<div role="dialog" v-show="shown">${box}</div>`), []);
    for (const source of [
      box,
      `<dialog>${box}</dialog>`,
      `<dialog open hidden>${box}</dialog>`,
      `<div role="dialog" popover>${box}</div>`,
      `<div role="dialog" aria-hidden="true">${box}</div>`,
      `<div role="dialog" aria-busy="true">${box}</div>`,
      `<div role="dialog" inert>${box}</div>`,
      `<div role="dialog"><dialog>${box}</dialog></div>`,
      `<style>.closed { display: none }</style><div class="closed" role="dialog">${box}</div>`,
      `<dialog open>${box.replace('role="listbox"', 'role="listbox" aria-owns="external-option"')}</dialog>`,
    ]) assert.deepEqual(html(source), [], source);
  });

  it("follows a JSX dialog's open state without duplicating a linked popup finding", () => {
    const source = `function Picker({ show }) { return <>
      <button aria-controls="results" aria-expanded={show}>Open</button>
      {show && <dialog open={show}><div id="results" role="listbox">No matches</div></dialog>}
    </>; }`;
    const [finding, ...remaining] = jsx(source);
    assert.equal(remaining.length, 0);
    assert.equal(finding?.offset, source.indexOf('<div id="results"'));
    assert.match(finding.message, /Open dialog/);
    assert.deepEqual(jsx(source.replace('{show && <dialog', '{!show && <dialog')), []);
    assert.deepEqual(jsx(source.replace('open={show}', 'open={false}')), []);
    assert.deepEqual(jsx(source.replace('open={show}', 'open={otherState}')), []);
  });

  it("leaves loading, hidden, and ambiguous targets clear", () => {
    const source = immich(true);
    for (const markup of [
      `<section aria-busy="true">${source}</section>`,
      source.replace('role="listbox"', 'role="listbox" aria-busy="true"'),
      source.replace('role="listbox"', 'role="listbox" aria-hidden="true"'),
      source.replace('role="listbox"', 'role="listbox" aria-owns="portalled-option"'),
      `<style>#search-filters { display: none }</style>${source}`,
      `<dialog>${source}</dialog>`,
      `${source}<div id="search-filters"></div>`,
      source.replace('aria-expanded="true"', 'aria-expanded="{{open}}"'),
      '<button aria-controls="closed">Search</button><div id="closed" role="listbox"></div>',
    ]) assert.deepEqual(html(markup), [], markup);
  });

  it("correlates a generated React ID and a shared open condition", () => {
    const source = `import { useId, useState } from "react";
      export default function Search() {
        const popup = useId();
        const [open] = useState(false);
        return <main>
          <input role="combobox" aria-controls={popup} aria-expanded={open} />
          {open && <div role="listbox" id={popup}><button>Search</button></div>}
        </main>;
      }`;
    assert.equal(jsx(source)[0]?.offset, source.indexOf('<div role="listbox"'));
    assert.deepEqual(jsx(source.replace('{open &&', '{!open &&')), []);
    assert.deepEqual(jsx(source.replace('id={popup}', 'id={anotherId}')), []);
    assert.deepEqual(jsx(source.replace('<button>Search</button>', '<Options />')), []);
    assert.deepEqual(jsx(source.replace('<button>Search</button>', '{children}')), []);
    assert.deepEqual(jsx(source.replace('<button>Search</button>', '{show && <div role="option">Option</div>}')), []);
  });

  it("does not match IDs across alternative returns or unrelated components", () => {
    assert.deepEqual(jsx(`
      function Search() {
        if (show) return <input role="combobox" aria-controls="search" aria-expanded="true" />;
        return <div id="search" role="listbox" />;
      }
      function Other() { return <div id="search" role="listbox" />; }
    `), []);
  });

  it("reports a listbox introduced by a resolved React wrapper with its caller's location", () => {
    const source = `const Popup = (props) => <div role="listbox" {...props} />;
      export default function Search() {
        return <main>
          <input role="combobox" aria-controls="search" aria-expanded="true" />
          <Popup id="search" />
        </main>;
      }`;
    const findings = jsx(source);
    assert.equal(findings.length, 1);
    assert.equal(findings[0].offset, source.indexOf('<Popup'));
    assert.equal(findings[0].line, 4);
  });
});
