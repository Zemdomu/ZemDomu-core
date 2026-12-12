import { strict as assert } from 'assert';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { ProjectLinter } from '../src/project-linter';

describe('default cross-component rules', () => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'zemdomu-cross-defaults-')));
  const entry = path.join(root, 'Page.tsx');

  before(() => {
    writeFileSync(path.join(root, 'Header.tsx'),
      'export default () => <header><h1 id="title">Brand</h1><h4>Details</h4></header>;');
    writeFileSync(entry,
      'import Header from "./Header"; export default () => <main><h1 id="title">Page</h1><Header /></main>;');
    writeFileSync(path.join(root, 'PageHeader.vue'), '<template><header><h1>Brand</h1></header></template>');
    writeFileSync(path.join(root, 'Page.vue'),
      '<script setup>import PageHeader from "./PageHeader.vue";</script><template><main><h1>Page</h1><PageHeader /></main></template>');
  });
  after(() => rmSync(root, { recursive: true, force: true }));

  it('runs the default rules through the CLI with only an entry file', () => {
    const result = spawnSync(process.execPath,
      [path.resolve(__dirname, '../src/cli.js'), 'check', entry, '--cross', '--format', 'json'],
      { cwd: root, encoding: 'utf8' });
    assert.equal(result.status, 1, result.stderr);
    const diagnostics = JSON.parse(result.stdout);
    assert.ok(diagnostics.some((d: { code: string }) => d.code === 'ZMD003'));
    assert.ok(diagnostics.some((d: { code: string }) => d.code === 'ZMD016'));
  });

  it('uses the same defaults for React and Vue API callers', async () => {
    for (const file of [entry, path.join(root, 'Page.vue')]) {
      const results = await new ProjectLinter({ rootDir: root, crossComponentAnalysis: true })
        .lintPageDiagnostics([file]);
      assert.ok(results.some(r => r.rule === 'singleH1'), file);
      assert.ok(results.filter(r => r.rule === 'singleH1').every(r => r.severity === 'warning'));
    }
  });

  it('respects explicit off values and does not enable cross checks implicitly', async () => {
    for (const options of [
      { crossComponentAnalysis: true, rules: { singleH1: 'off', uniqueIds: 'off' } as const },
      { crossComponentAnalysis: false },
    ]) {
      const diagnostics = await new ProjectLinter({ rootDir: root, ...options }).lintPageDiagnostics([entry]);
      assert.ok(!diagnostics.some(r => r.rule === 'singleH1'));
      assert.ok(!diagnostics.some(r => r.rule === 'uniqueIds'));
    }
  });

  it('does not combine separate renders or ambiguous component output into duplicate IDs', async () => {
    const cases = [
      'import Widget from "./Widget"; test("one", () => render(<Widget />)); test("two", () => render(<Widget />));',
      'import Widget from "./Widget"; export default function Page({ show }) { if (show) return <main><Widget /></main>; return <main><Widget /></main>; }',
      'import Widget from "./Widget"; export default ({ show }) => <main>{show ? <Widget /> : <Widget />}</main>;',
      'import Widget from "./Widget"; export default () => <Boundary fallback={<Widget />}><Widget /></Boundary>;',
      'import { Field, Label } from "./Widget"; export default () => <main><Label /><Field /></main>;',
    ];
    for (const [index, source] of cases.entries()) {
      const directory = path.join(root, `separate-${index}`);
      mkdirSync(directory);
      writeFileSync(path.join(directory, 'Widget.tsx'),
        'export default () => <div id="widget">Widget</div>; export const Field = () => <input />; export const Label = () => <label>Name</label>;');
      const page = path.join(directory, 'Page.tsx');
      writeFileSync(page, source);
      const diagnostics = await new ProjectLinter({ rootDir: directory, crossComponentAnalysis: true })
        .lintPageDiagnostics([page]);
      assert.ok(!diagnostics.some(d => d.rule === 'uniqueIds'), `case ${index}: ${source}`);
    }
  });
});
