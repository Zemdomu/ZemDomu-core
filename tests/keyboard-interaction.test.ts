import assert from 'assert';
import { lint, RULE_CODES } from '../src';

const rule = 'requireKeyboardInteraction';
const rules = Object.fromEntries(Object.keys(RULE_CODES).map(name => [name, name === rule ? 'warning' : 'off'])) as Record<string, 'warning' | 'off'>;
const findings = (source: string, forceHtml = false) => lint(source, { rules, forceHtml }).filter(result => result.rule === rule);

describe('keyboard interaction', () => {
  for (const [title, source] of [
    ['pointer-only div', '<div onClick={save}>Save</div>'],
    ['role without keyboard handler', '<div role="button" tabIndex={0} onClick={save}>Save</div>'],
    ['handler without focus', '<div role="button" onClick={save} onKeyDown={handleKey}>Save</div>'],
    ['handler without semantics', '<div tabIndex={0} onClick={save} onKeyDown={handleKey}>Save</div>'],
    ['null key handler', '<div role="button" tabIndex={0} onClick={save} onKeyDown={null}>Save</div>'],
    ['empty href', '<a href="" onClick={save}>Save</a>'],
    ['null href', '<a href={null} onClick={save}>Save</a>'],
    ['false href', '<a href={false} onClick={save}>Save</a>'],
  ]) {
    it(`reports ${title} at its source offset`, () => {
      const sourceFile = `export default function Page(){\n  return (${source});\n}`;
      const result = findings(sourceFile);
      assert.strictEqual(result.length, 1);
      assert.strictEqual(result[0].code, 'ZMD023');
      assert.strictEqual(result[0].severity, 'warning');
      assert.strictEqual(result[0].offset, sourceFile.indexOf(source));
    });
  }
  for (const source of [
    '<button onClick={save}>Save</button>',
    '<a href="/save" onClick={save}>Save</a>',
    '<input type="checkbox" onClick={save} />',
    '<div role="button" tabIndex={0} onClick={save} onKeyDown={handleKey}>Save</div>',
    '<div role="button" tabIndex={-1} onClick={save} onKeyUp={handleKey}>Save</div>',
    '<div contentEditable onClick={select}>Edit</div>',
    '<div aria-hidden="true" onClick={save}>Save</div>',
    '<div hidden><div onClick={save}>Save</div></div>',
    '<div style={{display: "none"}}><div onClick={save}>Save</div></div>',
    '<div aria-hidden={isHidden} onClick={save}>Save</div>',
    '<div onClick={save} {...props}>Save</div>',
    '<div role={role} onClick={save}>Save</div>',
    '<div onClick={null}>Save</div>',
    '<Unknown onClick={save}>Save</Unknown>',
  ]) {
    it(`does not invent a defect for ${source}`, () => assert.deepStrictEqual(findings(source), []));
  }
  it('honors rule disablement', () => {
    assert.ok(!lint('<div onClick={save}>Save</div>', { rules: { [rule]: 'off' } }).some(result => result.rule === rule));
  });
  for (const source of [
    '<div onclick="save()">Save</div>',
    '<div @click="save">Save</div>',
    '<div @click.stop="save">Save</div>',
    '<div v-on:click="save">Save</div>',
  ]) {
    it(`reports HTML/Vue pointer-only interaction: ${source}`, () => assert.strictEqual(findings(source, true).length, 1));
  }
  for (const source of [
    '<button onclick="save()">Save</button>',
    '<div role="button" tabindex="0" onclick="save()" onkeydown="key(event)">Save</div>',
    '<div role="button" tabindex="0" @click="save" @keydown.enter="save">Save</div>',
    '<div role="button" tabindex="0" v-on:click="save" v-on:keyup.enter="save">Save</div>',
    '<div hidden><div @click="save">Save</div></div>',
    '<div @click="save" v-bind="props">Save</div>',
    '<div @click="save" :role="role">Save</div>',
    '<div onclickoutside="save()">Save</div>',
  ]) {
    it(`handles HTML/Vue native, keyboard or unknown cases: ${source}`, () => assert.deepStrictEqual(findings(source, true), []));
  }
});
