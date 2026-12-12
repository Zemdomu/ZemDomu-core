import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { lint, ProjectLinter } from "../src";

describe("keyboard coverage regressions", () => {
  it("reports Mattermost's hover-only recap stats and accepts a CSS focus path", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "zmd-recap-hover-"));
    try {
      const file = path.join(root, "scheduled_recap_item.tsx");
      const styles = path.join(root, "scheduled_recap_item.scss");
      // Reduced from Mattermost's scheduled recap item and its nested stylesheet.
      const source = `import React, { useState } from "react";
        import "./scheduled_recap_item.scss";
        export function ScheduledRecapItem({ lastRunText, runCountText }) {
          const [isHovered, setIsHovered] = useState(false);
          return <div className="scheduled-recap-item"
            onMouseEnter={() => setIsHovered(true)} onMouseLeave={() => setIsHovered(false)}>
            <section className="scheduled-recap-item-actions">
              <div className={\`scheduled-recap-run-stats \${isHovered ? 'visible' : ''}\`}>
                <span>{lastRunText}</span><span>{runCountText}</span>
              </div>
              <button>Options</button>
            </section>
          </div>;
        }`;
      const css = `// Recap item styles
        .scheduled-recap-item {
          .scheduled-recap-run-stats {
            opacity: 0;
            &.visible { opacity: 1; }
          }
        }`;
      const project = new ProjectLinter({ rootDir: root });
      const findings = async () => (await project.lintFile(file)).get(file)
        ?.filter(result => result.rule === "requireHoverKeyboardAccess") ?? [];
      await fs.writeFile(file, source);
      await fs.writeFile(styles, css);
      assert.deepEqual((await findings()).map(({ code, severity, offset }) => ({ code, severity, offset })),
        [{ code: "ZMD035", severity: "warning", offset: source.indexOf('<div className="scheduled-recap-item"') }]);
      await fs.writeFile(styles, css + ".scheduled-recap-item:focus-within .scheduled-recap-run-stats { opacity: 1; }");
      assert.deepEqual(await findings(), []);
      await fs.writeFile(styles, css.replace("opacity: 0", "opacity: 0.6"));
      assert.deepEqual(await findings(), []);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it("allows explicit focus on Directus's grid and catches the version without tabindex", () => {
    // Reduced from Directus's table-grid-picker.vue.
    const source = `<div class="table-grid-picker">
      <div class="grid" role="grid" tabindex="0" :aria-activedescendant="activeCellId" @keydown="onKeydown">
        <div role="row"><button id="first" role="gridcell" tabindex="-1">First cell</button></div>
      </div>
    </div>`;
    const findings = (input: string) => lint(input, { forceHtml: true, filePath: "table-grid-picker.vue" })
      .filter(result => result.rule === "requireActiveDescendantFocus");
    assert.deepEqual(findings(source), []);
    assert.deepEqual(findings(source.replace(' tabindex="0"', "")).map(({ code, severity, offset }) => ({ code, severity, offset })),
      [{ code: "ZMD036", severity: "error", offset: source.indexOf('<div class="grid"') }]);
  });

  it("skips inactive hosts hidden by CSS and leaves visible widgets in scope", () => {
    const source = '<style>.closed { display: none }</style>'
      + '<div class="closed"><div role="menu" aria-activedescendant="command"></div></div>'
      + '<div role="menu" aria-activedescendant="command"></div>';
    assert.deepEqual(lint(source, { forceHtml: true }).filter(result => result.code === "ZMD036")
      .map(result => result.offset), [source.lastIndexOf("<div")]);
  });
});
