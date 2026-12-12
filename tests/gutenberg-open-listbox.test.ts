import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ProjectLinter, RULE_CODES } from "../src";
import type { RuleSeverity } from "../src/linter";

// Reduced from Gutenberg's form-token-field at a9f8fbe94cdffd49bfbd8900ea969e737cf70fad.
// The ID is still made independently in each child from the shared instance prop.
const input = `import { forwardRef } from '@wordpress/element';
function TokenInput(props, forwardedRef) {
  const { instanceId, isExpanded, ...restProps } = props;
  const suggestionsId = \`suggestions-\${instanceId}\`;
  return <input ref={forwardedRef} {...restProps} role="combobox"
    aria-expanded={isExpanded} aria-controls={isExpanded ? suggestionsId : undefined} />;
}
export default forwardRef(TokenInput);`;

const popup = `import { __ } from '@wordpress/i18n';
export default function SuggestionsList({instanceId, suggestions = []}) {
  return <ul id={\`suggestions-\${instanceId}\`} role="listbox">
    {suggestions.map((item) => <li key={item} role="option">{item}</li>)}
    {suggestions.length === 0 && <li>{__('No items found')}</li>}
  </ul>;
}`;

const parent = `import { useState, useRef } from '@wordpress/element';
import { useInstanceId } from '@wordpress/compose';
import TokenInput from './token-input';
import SuggestionsList from './suggestions-list';
import { Flex } from './flex';
export default function FormTokenField(props) {
  const { suggestions = [], value = [], disabled = false, __experimentalExpandOnFocus = false } = props;
  const instanceId = useInstanceId(FormTokenField);
  const [isExpanded, setIsExpanded] = useState(false);
  const inputRef = useRef(null);
  function hasFocus() {
    return inputRef.current === inputRef.current?.ownerDocument.activeElement;
  }
  function onFocusHandler(event) {
    if (hasFocus() || event.target === null) {
      setIsExpanded(__experimentalExpandOnFocus || isExpanded);
    }
  }
  function getMatchingSuggestions(current = suggestions) {
    const matches = [];
    if (inputRef.current?.value === '') {
      current = current.filter(() => true);
    } else {
      current.forEach((item) => matches.push(item));
      current = matches;
    }
    return current.slice(0, 100);
  }
  function renderInput() {
    const inputProps = { instanceId, disabled, isExpanded };
    return <TokenInput {...inputProps} ref={inputRef} />;
  }
  function renderTokensAndInput() {
    const components = value.map((item) => <span key={item}>{item}</span>);
    components.splice(0, 0, renderInput());
    return components;
  }
  let tokenFieldProps = { className: 'form-token-field', tabIndex: -1 };
  const matchingSuggestions = getMatchingSuggestions();
  if (!disabled) {
    tokenFieldProps = Object.assign({}, tokenFieldProps, { onFocus: onFocusHandler });
  }
  return <div {...tokenFieldProps}>
    <Flex>{renderTokensAndInput()}</Flex>
    {isExpanded && <SuggestionsList instanceId={instanceId} suggestions={matchingSuggestions} />}
  </div>;
}`;

describe("Gutenberg token field source regression", () => {
  const rule = "requireOpenListboxOptions";
  const only = (severity: RuleSeverity) => Object.fromEntries(
    Object.keys(RULE_CODES).map(name => [name, name === rule ? severity : "off"]),
  );
  async function check(source = parent, list = popup, control = input, crossComponentAnalysis = true) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "zmd-gutenberg-listbox-"));
    try {
      const file = path.join(root, "index.tsx");
      await Promise.all([
        fs.writeFile(file, source),
        fs.writeFile(path.join(root, "token-input.tsx"), control),
        fs.writeFile(path.join(root, "suggestions-list.tsx"), list),
        fs.writeFile(path.join(root, "flex.tsx"), "export const Flex = ({children}) => <div>{children}</div>;"),
      ]);
      const project = new ProjectLinter({ rootDir: root, crossComponentAnalysis, rules: only("error") });
      return (await project.lintFile(file)).get(file)?.filter(result => result.rule === rule) ?? [];
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  }

  it("reports the open-on-focus path at the imported popup call site", async () => {
    const [finding, ...remaining] = await check();
    assert.equal(remaining.length, 0);
    assert.equal(finding?.code, "ZMD037");
    assert.equal(finding.offset, parent.indexOf("<SuggestionsList"));
    assert.match(finding.message, /"__experimentalExpandOnFocus"/);
  });

  it("accepts a popup that is gated on having suggestions", async () => {
    assert.deepEqual(await check(parent.replace("{isExpanded &&", "{isExpanded && matchingSuggestions.length > 0 &&")), []);
    assert.deepEqual(await check(parent.replace(
      "if (hasFocus() || event.target === null)", "if (hasFocus() && getMatchingSuggestions().length > 0)",
    )), []);
  });

  it("allows a real fallback option or a loading state", async () => {
    assert.deepEqual(await check(parent, popup.replace("<li>{__('No items found')}", '<li role="option">{__(\'No items found\')}')), []);
    assert.deepEqual(await check(parent, popup.replace('role="listbox"', 'role="listbox" aria-busy="true"')), []);
  });

  it("allows a collection known to receive a fallback item before rendering", async () => {
    assert.deepEqual(await check(parent.replace(
      "return current.slice(0, 100);", 'const count = current.push("fallback"); return current.slice(0, 100);',
    )), []);
  });

  it("does not report a hidden popup or an unreachable focus handler", async () => {
    assert.deepEqual(await check(parent.replace("return <div {...tokenFieldProps}>", "return <dialog open={false} {...tokenFieldProps}>")
      .replace("</div>;\n}", "</dialog>;\n}")), []);
    assert.deepEqual(await check(parent.replace("className: 'form-token-field',", "hidden: true, className: 'form-token-field',")), []);
    assert.deepEqual(await check(parent.replace("function onFocusHandler(event) {", "function onFocusHandler(event) {\n    return;")), []);
    assert.deepEqual(await check(parent.replace("import { Flex } from './flex';", "const Flex = () => <div />;")), []);
  });

  it("leaves unlinked and unavailable source relationships clear", async () => {
    assert.deepEqual(await check(parent, popup, input.replace("suggestions-", "other-")), []);
    assert.deepEqual(await check(parent.replace("<SuggestionsList instanceId={instanceId}", "<SuggestionsList instanceId={otherId}")), []);
    assert.deepEqual(await check(parent.replace("disabled = false", "disabled = true")), []);
    assert.deepEqual(await check(parent, popup, input, false), []);
  });
});
