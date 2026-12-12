import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { lint, ProjectLinter, RULE_CODES } from '../src';
import type { RuleSeverity } from '../src/linter';

const only = (name: string, severity: RuleSeverity = 'warning') => Object.fromEntries(Object.keys(RULE_CODES).map(rule => [rule, rule === name ? severity : 'off'])) as Record<string, RuleSeverity>;
const nested = (source: string, html = false, filePath?: string) => lint(source, { forceHtml: html, filePath, rules: only('noNestedInteractive') });

describe('nested interactive source controls', () => {
  for (const [name, markup, target] of [
    ['button-link', '<button>Save <a href="/more">More</a></button>', '<a '],
    ['button-input', '<button><input type="text" /></button>', '<input '],
    ['link-button', '<a href="/item"><button>Buy</button></a>', '<button>'],
    ['role-button-select', '<div role="button"><select><option>Buy</option></select></div>', '<select>'],
    ['deep-link', '<button><span><a href="/more">More</a></span></button>', '<a '],
  ]) for (const html of [false, true]) it(`reports ${name} (${html ? 'HTML' : 'JSX'}) at its source`, () => {
    const source = html ? `\n${markup}` : `export default () => (\n${markup}\n);`;
    const results = nested(source, html);
    assert.equal(results.length, 1);
    assert.equal(results[0].code, 'ZMD024');
    assert.equal(results[0].offset, source.indexOf(target));
    assert.equal(results[0].line, 1);
  });
  for (const markup of [
    '<button>Save</button>', '<a href="/more"><span>More</span></a>',
    '<div><button>Save</button><a href="/more">More</a></div>', '<button><span>Save</span></button>',
    '<div><input type="text" /></div>', '<div role="listbox"><div role="option" tabindex="0">Item</div></div>',
    '<button><input disabled /></button>', '<button><input type="hidden" /></button>',
    '<div hidden><button><a href="/more">More</a></button></div>', '<button><a>Text</a></button>',
  ]) for (const html of [false, true]) it(`accepts ${markup} (${html ? 'HTML' : 'JSX'})`, () => assert.deepEqual(nested(html ? markup : `export default () => (${markup});`, html), []));
  for (const markup of [
    '<button {...props}><a href="/more">More</a></button>', '<button><a href={href}>More</a></button>',
    '<button hidden={hidden}><a href="/more">More</a></button>', '<button render={<a href="/more">More</a>}>Save</button>',
    '<button>{() => <a href="/more">More</a>}</button>', '<button><Unknown><a href="/more">More</a></Unknown></button>',
    '<button><my-control><a href="/more">More</a></my-control></button>',
  ]) it(`defers unresolved output ${markup}`, () => assert.deepEqual(nested(`export default () => (${markup});`), []));
  it('retains JSX false boolean semantics and HTML boolean presence', () => {
    assert.equal(nested('<button disabled={false}><a href="/more">More</a></button>').length, 1);
    assert.equal(nested('<button disabled="false"><a href="/more">More</a></button>', true).length, 0);
    assert.equal(nested('<button hidden="false"><a href="/more">More</a></button>', true).length, 0);
  });
  it('defers Vue components, slots and bound attributes', () => {
    for (const markup of ['<button><Section><a href="/">More</a></Section></button>', '<button :disabled="disabled"><a href="/">More</a></button>', '<button><slot><a href="/">Fallback</a></slot></button>']) assert.deepEqual(nested(`<template>${markup}</template>`, true, 'Page.vue'), []);
  });
  it('excludes disabled fieldsets, inert templates, and noneditable spans', () => {
    for (const source of ['<button><fieldset disabled><input /></fieldset></button>', '<template><button><a href="/">More</a></button></template>', '<button><input type="HIDDEN" /></button>']) assert.deepEqual(nested(source, true), []);
    assert.deepEqual(nested('<button><span contentEditable={false}>Text</span></button>'), []);
    assert.deepEqual(nested('<button><span contentEditable="invalid">Text</span></button>'), []);
    assert.deepEqual(nested('<button><summary>Plain summary outside details</summary></button>'), []);
  });
  it('checks a supported local wrapper at its call site', () => {
    const source = 'function Button(props){return <button {...props}>{props.children}</button>} export default function Page(){return <Button><a href="/more">More</a></Button>}';
    const results = nested(source);
    assert.equal(results.length, 1);
    assert.equal(results[0].offset, source.indexOf('<a '));
  });
  it('supports severity and disablement', () => {
    const source = '<button><a href="/more">More</a></button>';
    assert.equal(lint(source, { rules: only('noNestedInteractive', 'error') })[0].severity, 'error');
    assert.deepEqual(lint(source, { rules: only('noNestedInteractive', 'off') }), []);
  });
});

async function project(files: Record<string, string>, rule: string, entry = 'Page.tsx', configured = true, extra: Record<string, unknown> = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zemdomu-control-composition-'));
  for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(root, name), content);
  try {
    const diagnostics = await new ProjectLinter({ rootDir: root, rules: only(rule), pages: configured ? [{ route: '/example', entryFile: entry }] : [], ...extra }).lintPageDiagnostics([path.join(root, entry)]);
    return diagnostics.filter(diagnostic => diagnostic.rule === rule).map(diagnostic => ({ ...diagnostic, fileName: path.basename(diagnostic.source.file) }));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

describe('composed control rules', () => {
  it('finds an independent control imported into a resolved listbox', async () => {
    const files = {
      'Page.tsx': `import Filter from './Filter'; export default function Page(){return <main><div role="listbox"><div role="option">Cats</div><Filter /></div></main>}`,
      'Filter.tsx': `export default function Filter(){return <button>Filter</button>}`,
    };
    const [finding, ...remaining] = await project(files, 'noUnsupportedListboxControls');
    assert.equal(remaining.length, 0);
    assert.equal(finding?.code, 'ZMD040');
    assert.equal(finding.fileName, 'Page.tsx');
    files['Page.tsx'] = files['Page.tsx'].replace('<Filter /></div>', '</div><Filter />');
    assert.deepEqual(await project(files, 'noUnsupportedListboxControls'), []);
  });
  it('resolves a tab parent across components and preserves explicit ARIA ownership', async () => {
    const files = {
      'Page.tsx': `import SettingsTab from './SettingsTab'; export default function Page(){return <main><div role="tablist"><div role="group"><SettingsTab /></div></div></main>}`,
      'SettingsTab.tsx': `export default function SettingsTab(){return <button role="tab" id="profile">Profile</button>}`,
    };
    const [finding, ...remaining] = await project(files, 'requireAriaParent');
    assert.equal(remaining.length, 0);
    assert.equal(finding?.code, 'ZMD039');
    assert.equal(finding.fileName, 'SettingsTab.tsx');
    assert.equal(finding.page, '/example');
    files['Page.tsx'] = files['Page.tsx'].replace('role="tablist"', 'role="tablist" aria-owns="profile"');
    assert.deepEqual(await project(files, 'requireAriaParent'), []);
  });
  it('clears a local result when another component owns the tab', async () => {
    const files = {
      'Page.tsx': `import TabList from './TabList'; import SettingsTab from './SettingsTab'; export default function Page(){return <main><TabList /><SettingsTab /></main>}`,
      'TabList.tsx': `export default function TabList(){return <div role="tablist" aria-owns="profile" />}`,
      'SettingsTab.tsx': `export default function SettingsTab(){return <div role="group"><button role="tab" id="profile">Profile</button></div>}`,
    };
    assert.equal((await project(files, 'requireAriaParent', 'SettingsTab.tsx', false)).length, 1);
    assert.deepEqual(await project(files, 'requireAriaParent', 'Page.tsx', true, { crossComponentAnalysis: true }), []);
  });
  it('finds an open listbox without options across configured component imports', async () => {
    const files = {
      'Page.tsx': `import Search from './Search'; import Popup from './Popup';
        export default function Page(){return <main><Search /><Popup /></main>}`,
      'Search.tsx': `export default function Search(){return <input role="combobox" aria-expanded={true} aria-controls="results" />}`,
      'Popup.tsx': `export default function Popup(){return <div role="listbox" id="results"><button>Filter</button></div>}`,
    };
    const [finding, ...remaining] = await project(files, 'requireOpenListboxOptions');
    assert.equal(remaining.length, 0);
    assert.equal(finding.code, 'ZMD037');
    assert.equal(finding.fileName, 'Popup.tsx');
    assert.equal(finding.page, '/example');
    files['Popup.tsx'] = files['Popup.tsx'].replace('<button>Filter</button>', '<button role="option">Result</button>');
    assert.deepEqual(await project(files, 'requireOpenListboxOptions'), []);
  });
  it('finds an empty listbox inside an open dialog across component imports', async () => {
    const files = {
      'Page.tsx': `import Results from './Results'; export default function Page(){return <dialog open><Results /></dialog>}`,
      'Results.tsx': `export default function Results(){return <div role="listbox">No matching items found</div>}`,
    };
    const [finding, ...remaining] = await project(files, 'requireOpenListboxOptions');
    assert.equal(remaining.length, 0);
    assert.equal(finding?.code, 'ZMD037');
    assert.equal(finding.fileName, 'Results.tsx');
    files['Page.tsx'] = files['Page.tsx'].replace('<dialog open>', '<dialog>');
    assert.deepEqual(await project(files, 'requireOpenListboxOptions'), []);
  });
  it('reports an imported link within a button and clears after separating controls', async () => {
    const files = { 'Page.tsx': `import More from './More'; export default function Page(){return <main><button>Save <More /></button></main>}`, 'More.tsx': `export default function More(){return <a href="/more">More</a>}` };
    const findings = await project(files, 'noNestedInteractive');
    assert.equal(findings.length, 1);
    assert.equal(findings[0].fileName, 'More.tsx');
    assert.equal(findings[0].page, '/example');
    assert.deepEqual(findings[0].componentPath, ['Page', 'More']);
    assert.ok(findings[0].relatedLocations?.some(location => location.source.file.endsWith('Page.tsx')));
    files['Page.tsx'] = `import More from './More'; export default function Page(){return <main><button>Save</button><More /></main>}`;
    assert.deepEqual(await project(files, 'noNestedInteractive'), []);
  });
  it('reports only the conflicting occurrence, without merging a sibling instance', async () => {
    const findings = await project({ 'Page.tsx': `import More from './More'; export default function Page(){return <main><button><More /></button><More /></main>}`, 'More.tsx': `export default function More(){return <a href="/more">More</a>}` }, 'noNestedInteractive');
    assert.equal(findings.length, 1);
  });
  it('does not duplicate file and page findings', async () => {
    assert.equal((await project({ 'Page.tsx': `export default function Page(){return <main><button><a href="/">More</a></button></main>}` }, 'noNestedInteractive')).length, 1);
  });
  it('supports imported Vue controls with SFC source locations', async () => {
    const findings = await project({ 'Page.vue': `<script setup>import More from './More.vue'</script><template><main><button><More /></button></main></template>`, 'More.vue': `<template><a href="/more">More</a></template>` }, 'noNestedInteractive', 'Page.vue');
    assert.equal(findings.length, 1);
    assert.equal(findings[0].fileName, 'More.vue');
    assert.equal(findings[0].source.column, '<template>'.length);
  });
  it('honors depth, disabled cross-component analysis, and missing page identity', async () => {
    const files = { 'Page.tsx': `import More from './More'; export default function Page(){return <main><button><More /></button></main>}`, 'More.tsx': `export default function More(){return <a href="/more">More</a>}` };
    for (const options of [{crossComponentAnalysis:false}, {crossComponentDepth:0}]) assert.deepEqual(await project(files, 'noNestedInteractive', 'Page.tsx', true, options), []);
    assert.deepEqual(await project(files, 'noNestedInteractive', 'Page.tsx', false), []);
  });
  for (const attribute of ['aria-labelledby', 'aria-describedby']) it(`validates ${attribute} across imports and clears after repair`, async () => {
    const files = { 'Page.tsx': `import Title from './Title'; export default function Page(){return <main><button ${attribute}="title missing">Save</button><Title /></main>}`, 'Title.tsx': `export default function Title(){return <h1 id="title">Products</h1>}` };
    const findings = await project(files, 'validAriaReferences');
    assert.equal(findings.length, 1);
    assert.equal(findings[0].code, 'ZMD025');
    assert.equal(findings[0].fileName, 'Page.tsx');
    assert.match(findings[0].message, /"missing"/);
    assert.ok(!findings[0].message.includes('"title"'));
    files['Title.tsx'] = `export default function Title(){return <h1 id="title"><span id="missing">Products</span></h1>}`;
    assert.deepEqual(await project(files, 'validAriaReferences'), []);
  });
  it('checks both references on a provably open combobox across component imports', async () => {
    const files = {
      'Page.tsx': `import Options from './Options'; export default function Page(){return <main>
        <input role="combobox" aria-expanded={true} aria-controls="list missing-list" aria-activedescendant="stale-option" />
        <Options />
      </main>}`,
      'Options.tsx': `export default function Options(){return <ul id="list" role="listbox"><li id="active" role="option">Active</li></ul>}`,
    };
    const findings = await project(files, 'validAriaReferences');
    assert.deepEqual(findings.map(({ code, fileName }) => [code, fileName]), [
      ['ZMD025', 'Page.tsx'], ['ZMD025', 'Page.tsx'],
    ]);
    assert.ok(findings.some(finding => finding.message.includes('aria-controls references missing id "missing-list"')));
    assert.ok(findings.some(finding => finding.message.includes('aria-activedescendant references missing id "stale-option"')));
    files['Page.tsx'] = files['Page.tsx'].replace('list missing-list', 'list').replace('stale-option', 'active');
    assert.deepEqual(await project(files, 'validAriaReferences'), []);
  });
  it('checks the selected search tab and permits an unmounted inactive panel', async () => {
    // Reduced from Mattermost's MessagesOrFilesSelector and its one selected search results panel.
    const files = {
      'Page.tsx': `import SearchTabs from './SearchTabs'; export default function Page(){return <main>
        <SearchTabs /><div role="tabpanel" id="messagesPanel">Message results</div>
      </main>}`,
      'SearchTabs.tsx': `export default function SearchTabs(){return <div role="tablist">
        <button role="tab" aria-selected={true} aria-controls="messagesPanel">Messages</button>
        <button role="tab" aria-selected={false} aria-controls="filesPanel">Files</button>
      </div>}`,
    };
    assert.deepEqual(await project(files, 'validAriaReferences'), []);
    files['Page.tsx'] = files['Page.tsx'].replace('messagesPanel', 'wrongPanel');
    const [finding, ...remaining] = await project(files, 'validAriaReferences');
    assert.equal(remaining.length, 0);
    assert.equal(finding.fileName, 'SearchTabs.tsx');
    assert.match(finding.message, /aria-controls references missing id "messagesPanel"/);
  });
  it('defers inactive, generated, and unresolved widget targets', async () => {
    const cases = [
      '<button aria-controls="unmounted" aria-expanded={false}>Details</button>',
      '<button aria-controls="unmounted" aria-expanded={open}>Details</button>',
      '<input role="combobox" aria-expanded={false} aria-controls="unmounted" aria-activedescendant="last-item" />',
      '<dialog><input role="combobox" aria-expanded={true} aria-controls="unmounted" /></dialog>',
      '<div aria-hidden="true"><div role="grid" tabIndex={0} aria-activedescendant="row" /></div>',
      '<div role="listbox" tabIndex={0} aria-activedescendant={currentId} />',
      '<div role={role} aria-expanded={false} aria-activedescendant="last-item" />',
      '<div role="listbox" tabIndex={0} aria-activedescendant="next" /><span id={generated}>Next</span>',
      '<input role="combobox" aria-expanded={true} aria-controls="popup" />{show && <div id="popup" />}',
    ];
    for (const markup of cases) assert.deepEqual(await project({
      'Page.tsx': `export default function Page(){return <main>${markup}</main>}`,
    }, 'validAriaReferences'), [], markup);
  });
  it('checks active descendants of custom grids and expanded disclosures in a Vue page', async () => {
    const files = { 'Page.vue': `<template><main>
      <div role="grid" tabindex="0" aria-activedescendant="current"></div>
      <button aria-expanded="true" aria-controls="help">More</button>
    </main></template>` };
    const findings = await project(files, 'validAriaReferences', 'Page.vue');
    assert.deepEqual(findings.map(finding => finding.message.split(' references')[0]).sort(), [
      'aria-activedescendant', 'aria-controls',
    ]);
    files['Page.vue'] = files['Page.vue'].replace('</main>', '<div :[attribute]="id"></div></main>');
    assert.deepEqual(await project(files, 'validAriaReferences', 'Page.vue'), []);
  });
  it('does not borrow IDs from another configured page', async () => {
    const findings = await project({ 'Page.tsx': `export default function Page(){return <main><button aria-labelledby="other">Save</button></main>}`, 'Other.tsx': `export default function Other(){return <main id="other">Other</main>}` }, 'validAriaReferences', 'Page.tsx', true, { pages: [{route:'/one',entryFile:'Page.tsx'},{route:'/two',entryFile:'Other.tsx'}] });
    assert.equal(findings.length, 1);
    assert.equal(findings[0].page, '/one');
  });
  it('accepts hidden targets, self references, whitespace and repeated tokens', async () => {
    assert.deepEqual(await project({ 'Page.tsx': `export default function Page(){return <main><button id="self" aria-labelledby="self title title">Save</button><span hidden id="title">Product</span></main>}` }, 'validAriaReferences'), []);
  });
  for (const [name, extra] of [
    ['dynamic-id', '<span id={id}>Title</span>'], ['spread', '<span {...props}>Title</span>'],
    ['runtime-children', '{children}'], ['portal', '{createPortal(<span id="missing">Title</span>, document.body)}'],
    ['unresolved-component', '<Unknown />'], ['conditional-target', '{show && <span id="missing">Title</span>}'],
    ['injected-html', '<div dangerouslySetInnerHTML={{__html: markup}} />'],
    ['custom-element', '<my-control />'],
    ['unused-render-helper', '<div render={() => <span id="other">Unused</span>} />'],
  ]) it(`defers absence proofs with ${name}`, async () => {
    assert.deepEqual(await project({ 'Page.tsx': `export default function Page(){return <main><button aria-labelledby="missing">Save</button>${extra}</main>}` }, 'validAriaReferences'), []);
  });
  it('does not warn on a shared control rendered only in a callback or prop', async () => {
    for (const source of [
      'import More from "./More"; export default function Page(){return <main><button>{() => <More />}</button></main>}',
      'import More from "./More"; export default function Page(){return <main><button render={<More />}>Save</button></main>}',
    ]) assert.deepEqual(await project({'Page.tsx': source, 'More.tsx': 'export default function More(){return <a href="/">More</a>}'}, 'noNestedInteractive'), []);
  });
  it('keeps unknown ARIA values and disabled rules silent and supports error severity', async () => {
    const files = {'Page.tsx':'export default function Page(){return <main><button aria-labelledby="missing">Save</button></main>}'};
    const error = await project(files, 'validAriaReferences', 'Page.tsx', true, {rules:only('validAriaReferences', 'error')});
    assert.equal(error[0].severity, 'error');
    assert.deepEqual(await project(files, 'validAriaReferences', 'Page.tsx', true, {rules:only('validAriaReferences', 'off')}), []);
    assert.deepEqual(await project({'Page.tsx':'export default function Page(){return <main><button aria-labelledby={labelId}>Save</button></main>}'}, 'validAriaReferences'), []);
  });
  it('validates JSX entries and respects inline disable directives', async () => {
    const source = 'export default function Page(){return <main>\n{/* zemdomu-disable-next-line validAriaReferences */}\n<button aria-labelledby="missing">Save</button></main>}';
    assert.equal((await project({'Page.jsx':source.replace('{/* zemdomu-disable-next-line validAriaReferences */}', '')}, 'validAriaReferences', 'Page.jsx')).length, 1);
    assert.deepEqual(await project({'Page.jsx':source}, 'validAriaReferences', 'Page.jsx'), []);
  });
  it('does not invent an isolated-file or unconfigured-page ARIA finding', async () => {
    const source = 'export default function Page(){return <button aria-labelledby="missing">Save</button>}';
    assert.deepEqual(lint(source, {rules:only('validAriaReferences')}), []);
    assert.deepEqual(await project({'Page.tsx':source}, 'validAriaReferences', 'Page.tsx', false), []);
  });
  it('supports Vue references and defers unknown bound IDs', async () => {
    const files = {'Page.vue': '<template><main><button aria-describedby="help">Save</button></main></template>'};
    assert.equal((await project(files, 'validAriaReferences', 'Page.vue')).length, 1);
    files['Page.vue'] = '<template><main><button aria-describedby="help">Save</button><p :id="id">Help</p></main></template>';
    assert.deepEqual(await project(files, 'validAriaReferences', 'Page.vue'), []);
  });
});
