import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ProjectLinter, RULE_CODES } from "../src";
import type { RuleSeverity } from "../src/linter";

// Reduced from Home Assistant frontend ee8ae2a2efa7bfce78b6607532e6532224252d59.
// Keep the dialog property binding, local render helper, mixin role, Lit repeat
// directive, and the search branch that inserts a presentation row.
const fixtures = {
  "ha-generic-picker.ts": `import "@home-assistant/webawesome/dist/components/popover/popover";
import { LitElement, html, nothing } from "lit";
import { customElement, property, state } from "lit/decorators";
import "./ha-picker-combo-box";

@customElement("ha-generic-picker")
export class Picker extends LitElement {
  @property({ type: Boolean }) public allowCustomValue = false;
  @property({ type: Boolean }) public loading = false;
  @property() public getAdditionalItems?: () => unknown[];
  @property() public searchFn?: () => unknown[];
  @state() private wrapperOpen = false;
  @state() private opened = false;

  render() {
    return html\`<div ?inert=\${this.loading}>
        <slot name="field"><button @click=\${this.open}>Device action</button></slot>
      </div>
      \${this.wrapperOpen || this.opened ? html\`
        <wa-popover .open=\${this.wrapperOpen} @wa-after-show=\${this.afterShow}
          role="dialog" aria-modal="true" aria-label="Select option">
          \${this.renderPicker()}
        </wa-popover>\` : nothing}\`;
  }
  open() { this.wrapperOpen = true; }
  afterShow() { this.opened = true; }
  renderPicker() {
    if (!this.wrapperOpen && !this.opened) { return nothing; }
    return html\`<ha-picker-combo-box
      .allowCustomValue=\${this.allowCustomValue}
      .getAdditionalItems=\${this.getAdditionalItems}
      .searchFn=\${this.searchFn}
    ></ha-picker-combo-box>\`;
  }
}`,
  "ha-picker-combo-box.ts": `import { LitElement, html } from "lit";
import { customElement, property } from "lit/decorators";
import { repeat } from "lit/directives/repeat";
import { searchResults } from "./search-results";
import "./ha-list-selectable";

const NO_ITEMS = "no-items";
@customElement("ha-picker-combo-box")
export class Combo extends LitElement {
  @property() public allowCustomValue = false;
  @property() public getAdditionalItems?: () => unknown[];
  @property() public searchFn?: (query: string, rows: unknown[]) => unknown[];
  private items = [];
  render() {
    return html\`<input type="search" @input=\${this.filterChanged}>
      \${this.renderPlainList()}\`;
  }
  renderPlainList() {
    return html\`<ha-list-selectable>
      \${repeat(this.items, this.key, this.renderPlainRow)}
    </ha-list-selectable>\`;
  }
  renderPlainRow = (item) => this.isOption(item)
    ? this.renderRow(item)
    : html\`<div role="presentation">\${this.renderRow(item)}</div>\`;
  isOption = (item) => !!item && typeof item !== "string" && item.id !== NO_ITEMS;
  renderRow(item) {
    if (item.id === NO_ITEMS) { return html\`<span>No matching items found</span>\`; }
    return html\`<div role="option">\${item.primary}</div>\`;
  }
  filterChanged = (event) => {
    this.applySearch(event.target.value);
  };
  applySearch(query) {
    if (!query) { return; }
    let results = searchResults(query);
    if (!results.length && !this.allowCustomValue) {
      results.push({ id: NO_ITEMS, primary: "" });
    }
    const additional = this.additionalItems(query);
    results.push(...additional);
    if (this.searchFn) {
      results = this.searchFn(query, results);
    }
    if (this.allowCustomValue && query) {
      results.push({ id: query, primary: query });
    }
    this.items = results;
  }
  additionalItems(query) {
    const rows = this.getAdditionalItems?.(query) || [];
    rows.forEach((row) => this.log(row));
    return rows;
  }
}`,
  "search-results.ts": `export function searchResults(query) {
  if (query === "unmatched") {
    return [];
  }
  return [{ id: "turn-on", primary: "Turn on light" }];
}`,
  "ha-list-selectable.ts": `import { customElement } from "lit/decorators";
import { SelectableMixin } from "./selectable-mixin";
import { ListBase } from "./list-base";
@customElement("ha-list-selectable")
export class Selectable extends SelectableMixin(ListBase) {}`,
  "selectable-mixin.ts": `export const SelectableMixin = (Base) => {
  class Selectable extends Base {
    protected readonly hostRole = "listbox";
  }
  return Selectable;
};`,
  "list-base.ts": `import { html, LitElement } from "lit";
export class ListBase extends LitElement {
  protected readonly hostRole = "list";
  render() { return html\`<slot></slot>\`; }
  connectedCallback() {
    super.connectedCallback();
    if (!this.hasAttribute("role") && this.hostRole) {
      this.setAttribute("role", this.hostRole);
    }
  }
}`,
};

describe("Home Assistant Lit dialog source", () => {
  const rule = "requireOpenListboxOptions";
  const entry = "ha-generic-picker.ts";
  const picker = "ha-picker-combo-box.ts";

  async function check(overrides: Record<string, string> = {}, crossComponentAnalysis = true) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "zmd-home-assistant-lit-"));
    try {
      await Promise.all(Object.entries({ ...fixtures, ...overrides }).map(([file, source]) =>
        fs.writeFile(path.join(root, file), source)));
      const rules: Record<string, RuleSeverity> = Object.fromEntries(
        Object.keys(RULE_CODES).map(id => [id, id === rule ? "error" : "off"]),
      );
      const project = new ProjectLinter({ rootDir: root, crossComponentAnalysis, rules });
      const file = path.join(root, entry);
      return (await project.lintFile(file)).get(file) ?? [];
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  }

  it("finds the empty listbox from the dialog and picker source", async () => {
    const [diagnostic, ...remaining] = await check();
    assert.equal(remaining.length, 0);
    assert.equal(diagnostic?.code, "ZMD037");
    assert.equal(diagnostic.offset, fixtures[entry].indexOf("<ha-picker-combo-box"));
    assert.match(diagnostic.message, /after filtering/);
  });

  it("leaves closed, hidden and unreachable dialogs clear", async () => {
    for (const source of [
      fixtures[entry].replace("this.wrapperOpen = true", "this.wrapperOpen = false"),
      fixtures[entry].replace('role="dialog"', 'role="dialog" hidden'),
      fixtures[entry].replace('role="dialog"', 'role="dialog" aria-busy="true"'),
      fixtures[entry].replace("public loading = false", "public loading = true"),
      fixtures[entry].replace("@click=", "@blur="),
    ]) assert.deepEqual(await check({ [entry]: source }), []);
    assert.deepEqual(await check({}, false), []);
  });

  it("defers when an option or a different accessible role is provided", async () => {
    assert.deepEqual(await check({ [picker]: fixtures[picker].replace("<span>No matching items found</span>",
      '<span role="option">No matching items found</span>') }), []);
    assert.deepEqual(await check({ [picker]: fixtures[picker].replace("<ha-list-selectable>",
      '<ha-list-selectable role="list">') }), []);
    assert.deepEqual(await check({ [picker]: fixtures[picker].replace("@input=", "@blur=") }), []);
    assert.deepEqual(await check({ "selectable-mixin.ts": fixtures["selectable-mixin.ts"].replace('"listbox"', '"list"') }), []);
    assert.deepEqual(await check({ "search-results.ts": 'export function searchResults() { return [{ id: "first" }]; }' }), []);
  });
});
