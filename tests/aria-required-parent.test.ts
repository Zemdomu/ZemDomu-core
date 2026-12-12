import assert from "node:assert/strict";
import { lint } from "../src";

const rule = "requireAriaParent";
const jsx = (source: string) => lint(source, { filePath: "settings_sidebar.tsx" }).filter(finding => finding.rule === rule);
const html = (source: string) => lint(source, { filePath: "page.html", forceHtml: true }).filter(finding => finding.rule === rule);

// Reduced from Mattermost's settings_sidebar.tsx at 1c84daba570df739a9ae0b55f9a3b918090bac4a.
// The tab button is returned by a private method and rendered through separate
// arrays for regular and plugin settings. Both arrays sit under semantic groups.
const mattermost = `import React from "react";
type Tab = { name: string; display?: boolean; newGroup?: boolean };
export default class SettingsSidebar extends React.PureComponent<{
  tabs: Tab[]; pluginTabs?: Tab[]; activeTab: string;
}> {
  private renderTab(tab: Tab) {
    return (
      <React.Fragment key={tab.name}>
        {tab.newGroup && <hr />}
        <button id={\`\${tab.name}Button\`} role="tab"
          aria-selected={this.props.activeTab === tab.name}>
          {tab.name}
        </button>
      </React.Fragment>
    );
  }
  public render() {
    const visibleTabs = this.props.tabs.filter(tab => tab.display !== false);
    const tabList = visibleTabs.map(tab => this.renderTab(tab));
    let pluginTabList: React.ReactNode;
    if (this.props.pluginTabs?.length) {
      pluginTabList = (
        <div role="group" aria-label="Plugin preferences">
          {this.props.pluginTabs.map(tab => this.renderTab(tab))}
        </div>
      );
    }
    return (
      <div id="tabList" role="tablist" aria-orientation="vertical">
        <div role="group">{tabList}</div>
        {pluginTabList}
      </div>
    );
  }
}`;

describe("required ARIA parents", () => {
  it("reports the grouped settings tabs from Mattermost's render helper", () => {
    const [finding, ...remaining] = jsx(mattermost);
    assert.equal(remaining.length, 0);
    assert.equal(finding?.code, "ZMD039");
    assert.equal(finding.severity, "error");
    assert.equal(finding.offset, mattermost.indexOf("<button"));
    assert.match(finding.message, /role="tablist"/);
    assert.deepEqual(jsx(mattermost.replace(/ role="group"/g, "")), []);
  });

  it("checks each rendered use of a shared tab helper", () => {
    assert.equal(jsx(mattermost.replace('<div role="group">{tabList}</div>', '<div>{tabList}</div>')).length, 1);
    assert.deepEqual(jsx(mattermost.replace("{tabList}</div>", "{null}</div>").replace("{pluginTabList}", "{null}")), []);
  });

  it("distinguishes ownership from aria-controls and preserves group ancestry", () => {
    const button = '<button role="tab" id="profile">Profile</button>';
    const page = (header: string) => `<main>${header}<div role="group" id="wrapper">${button}</div></main>`;
    assert.equal(html(page('<div role="tablist" aria-controls="profile"></div>')).length, 1);
    assert.equal(html(page('<div role="tablist" aria-owns="wrapper"></div>')).length, 1);
    assert.deepEqual(html(page('<div role="tablist" aria-owns="profile"></div>')), []);
  });

  it("defers a dynamic owner and skips native, hidden, and unresolved markup", () => {
    assert.deepEqual(jsx(`<main><div role="tablist" aria-owns={ids} /><div role="group"><button role="tab" id="profile">Profile</button></div></main>`), []);
    assert.deepEqual(jsx(`<Unknown><div role="group"><button role="tab">Settings</button></div></Unknown>`), []);
    assert.deepEqual(jsx(`<main>{false && <div role="group"><button role="tab">Settings</button></div>}</main>`), []);
    assert.deepEqual(html(`<select><optgroup label="Sizes"><option>Large</option></optgroup></select>`), []);
    assert.deepEqual(html(`<style>.closed { display: none }</style><div class="closed" role="group"><button role="tab">Settings</button></div>`), []);
  });
});
