import assert from 'assert';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { lint, ProjectLinter } from '../src';

describe('predictable JSX component semantics', () => {
  let root: string;
  beforeEach(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), 'zmd-jsx-semantics-')); });
  afterEach(async () => { await fs.rm(root, { recursive: true, force: true }); });
  const altFindings = (results: Map<string, { rule: string; filePath?: string; offset?: number }[]>) => [...results.values()].flat().filter(result => result.rule === 'requireAltText');
  const write = (file: string, source: string) => fs.writeFile(path.join(root, file), source);
  const scan = (options = {}) => new ProjectLinter({ rootDir: root, crossComponentAnalysis: true, ...options }).lintFiles([path.join(root, 'Page.tsx')]);

  it('checks forwarded props at the caller, clears after repair, and retains source offsets', async () => {
    await write('Image.tsx', 'export default function Image(props){ return <img {...props} />; }');
    const source = 'import Image from "./Image"; export default function Page(){ return <Image src="/product.png" />; }';
    await write('Page.tsx', source);
    const before = altFindings(await scan());
    assert.strictEqual(before.length, 1);
    assert.strictEqual(before[0].filePath, path.join(root, 'Page.tsx'));
    assert.strictEqual(before[0].offset, source.indexOf('<Image'));
    await write('Page.tsx', source.replace('src="/product.png"', 'src="/product.png" alt="Blue shirt"'));
    assert.deepStrictEqual(altFindings(await scan()), []);
  });
  it('resolves literal as props, defaults, aliases, and destructured forwarding', async () => {
    await write('Box.tsx', 'export const Box = ({as: Tag = "div", ...props}) => <Tag {...props} />;');
    await write('Page.tsx', 'import {Box as Primitive} from "./Box"; export default function Page(){ return <Primitive as={"img"} src="/photo" />; }');
    assert.strictEqual(altFindings(await scan()).length, 1);
    await write('Page.tsx', 'import {Box as Primitive} from "./Box"; export default function Page(){ return <Primitive as="img" src="/photo" alt="Blue shirt" />; }');
    assert.deepStrictEqual(altFindings(await scan()), []);
    await write('Box.tsx', 'export const Box = ({as: Tag = "img", alt: text, ...rest}) => <Tag {...rest} alt={text} />;');
    await write('Page.tsx', 'import {Box} from "./Box"; export default function Page(){ return <Box />; }');
    assert.strictEqual(altFindings(await scan()).length, 1);
  });
  it('respects wrapper attribute ordering rather than assuming all caller props reach the DOM', async () => {
    await write('Image.tsx', 'export default function Image(props){ return <img {...props} alt="" />; }');
    await write('Page.tsx', 'import Image from "./Image"; export default function Page(){ return <Image />; }');
    assert.deepStrictEqual(altFindings(await scan()), []);
    await write('Image.tsx', 'export default function Image({alt, ...rest}){ return <img {...rest} />; }');
    await write('Page.tsx', 'import Image from "./Image"; export default function Page(){ return <Image alt="Dropped by wrapper" />; }');
    assert.strictEqual(altFindings(await scan()).length, 1);
  });
  it('does not guess dynamic tags, caller spreads, external imports, conditional wrappers or shadowed bindings', async () => {
    await write('Box.tsx', 'export default function Box({as: Tag = "div", ...props}){ return <Tag {...props} />; }');
    for (const usage of ['<Box as={tag} />', '<Box as="img" {...props} />']) {
      await write('Page.tsx', `import Box from './Box'; export default function Page(){ return ${usage}; }`);
      assert.deepStrictEqual(altFindings(await scan()), []);
    }
    await write('Page.tsx', 'import Box from "external-library"; export default function Page(){ return <Box as="img" />; }');
    assert.deepStrictEqual(altFindings(await scan()), []);
    await write('Box.tsx', 'export default function Box(props){ return props.hidden ? null : <img {...props} />; }');
    await write('Page.tsx', 'import Box from "./Box"; export default function Page(){ return <Box />; }');
    assert.deepStrictEqual(altFindings(await scan()), []);
    await write('Box.tsx', 'export default function Box(props){ return <img {...props} />; }');
    await write('Page.tsx', 'import Box from "./Box"; export default function Page({Box}){ return <Box />; }');
    assert.deepStrictEqual(altFindings(await scan()), []);
  });
  it('honors cross-component disablement and depth zero', async () => {
    await write('Image.tsx', 'export default function Image(props){ return <img {...props} />; }');
    await write('Page.tsx', 'import Image from "./Image"; export default function Page(){ return <Image />; }');
    assert.deepStrictEqual(altFindings(await scan({ crossComponentAnalysis: false })), []);
    assert.deepStrictEqual(altFindings(await scan({ crossComponentDepth: 0 })), []);
  });
  it('supports local wrappers and forwards children without leaking semantics between bindings', () => {
    const source = 'const Box = ({as: Tag = "div", ...props}) => <Tag {...props} />; <Box as="img" />;';
    assert.strictEqual(lint(source).filter(result => result.rule === 'requireAltText').length, 1);
    const named = 'function Button({children, ...rest}){ return <button {...rest}>{children}</button>; } <Button>Save</Button>;';
    assert.deepStrictEqual(lint(named).filter(result => result.rule === 'requireButtonText'), []);
    const childProp = 'function Button(props){ return <button {...props} />; } <Button children="Save" />;';
    assert.deepStrictEqual(lint(childProp).filter(result => result.rule === 'requireButtonText'), []);
    const childDefault = 'function Button({children = "Save"}){ return <button>{children}</button>; } <Button />;';
    assert.deepStrictEqual(lint(childDefault).filter(result => result.rule === 'requireButtonText'), []);
  });
  it('retains original structure and custom-rule ASTs when resolving element semantics', () => {
    const source = 'function Title(){ return <h1>Product</h1>; } <Title />;';
    const results = lint(source, { customRules: [{
      name: 'sees-component', message: 'Original Title usage',
      test: node => node.type === 'JSXElement' && node.openingElement.name.type === 'JSXIdentifier'
        && node.openingElement.name.name === 'Title',
    }] });
    assert.ok(!results.some(result => result.rule === 'singleH1'));
    assert.strictEqual(results.filter(result => result.rule === 'sees-component').length, 1);
  });
});
