import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { lint, ProjectLinter } from "../src";

const rule = "ariaHiddenFocus";
const markup = '<div class="dialog" role="dialog" aria-hidden="true"><button>Close</button></div>';
const stylesheet = ".dialog { display: none } .dialog.open { display: block }";

describe("aria-hidden-focus stylesheet evidence", () => {
  it("uses supplied stylesheets for JSX and preserves warnings when the open class is present", () => {
    const options = { filePath: "Dialog.tsx", stylesheets: [stylesheet] };
    const jsx = markup.replace('class="dialog"', 'className="dialog"');
    assert.equal(lint(jsx, options).filter(result => result.rule === rule).length, 0);
    assert.equal(lint(jsx.replace('"dialog" role', '"dialog open" role'), options)
      .filter(result => result.rule === rule).length, 1);
  });

  it("keeps a possible override that depends only on the unresolved ID", () => {
    const options = { filePath: "Dialog.vue", forceHtml: true, stylesheets: [stylesheet + " #overridden { display: block }"] };
    const unknownId = markup.replace('class="dialog"', 'class="dialog" :id="modalId"');
    const renderedId = markup.replace('class="dialog"', 'class="dialog" id="other-dialog"');
    assert.equal(lint(unknownId, options).filter(result => result.rule === rule).length, 1);
    assert.equal(lint(renderedId, options).filter(result => result.rule === rule).length, 0);
  });

  it("dismisses overrides that require an absent ancestor even when the dialog ID is unresolved", () => {
    const options = { filePath: "Dialog.vue", forceHtml: true, stylesheets: [
      ".micromodal { display: none } #user-profile-modal #avatar { display: block }",
    ] };
    const dialog = '<div class="micromodal" :id="modalId" aria-hidden="true">'
      + '<div class="modal__container" role="dialog">'
      + '<button class="dialog_exit_button">Cancel</button><button class="dialog_submit_button">Submit</button>'
      + '</div></div>';
    const document = (body: string) => `<!doctype html><html><body>${body}</body></html>`;
    const findings = (source: string) => lint(source, options).filter(result => result.rule === rule).length;

    assert.equal(findings(document(dialog)), 0);
    assert.equal(findings(document(`<div id="user-profile-modal">${dialog}</div>`)), 2);
    assert.equal(findings(document(`<div :id="parentId">${dialog}</div>`)), 2);
    assert.equal(findings(`<html>${dialog}</html>`), 2);
    assert.equal(findings(dialog), 2);
  });

  it("keeps possible overrides when CSS nesting leaves the subject unresolved", () => {
    const source = `<html><body><div class="wrapper">${markup}</div></body></html>`;
    const stylesheets = [".dialog { display: none; .wrapper & { display: block } }"];
    assert.equal(lint(source, { filePath: "Dialog.html", stylesheets })
      .filter(result => result.rule === rule).length, 1);
  });

  it("loads a linked local stylesheet through ProjectLinter", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "zemdomu-dialog-styles-"));
    try {
      const file = path.join(root, "dialog.html");
      await fs.writeFile(path.join(root, "dialog.css"), stylesheet);
      const project = new ProjectLinter({ rootDir: root });
      const result = await project.lintFile(file, '<link rel="stylesheet" href="dialog.css">' + markup);
      assert.equal(result.get(file)?.filter(finding => finding.rule === rule).length, 0);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it("uses linked styles for widget naming when the hidden-focus rule is disabled", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "zemdomu-widget-name-styles-"));
    try {
      const file = path.join(root, "tabs.html");
      await fs.writeFile(path.join(root, "tabs.css"), ".closed { display: none }");
      const project = new ProjectLinter({ rootDir: root, rules: { ariaHiddenFocus: "off" } });
      const source = '<link rel="stylesheet" href="tabs.css"><div class="closed"><span role="tab"></span></div>'
        + '<span role="tab"></span>';
      const results = await project.lintFile(file, source);
      const names = results.get(file)?.filter(finding => finding.rule === "requireAriaWidgetName");
      assert.deepEqual(names?.map(finding => finding.offset), [source.lastIndexOf("<span")]);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it("retains the finding if a linked stylesheet is unavailable", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "zemdomu-dialog-styles-"));
    try {
      const file = path.join(root, "dialog.html");
      const project = new ProjectLinter({ rootDir: root, stylesheets: [stylesheet] });
      const result = await project.lintFile(file, '<link rel="stylesheet" href="missing.css">' + markup);
      assert.equal(result.get(file)?.filter(finding => finding.rule === rule).length, 1);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});
