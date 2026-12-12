import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { lint, ProjectLinter } from "../src";

describe("accessibility gaps verified against public apps", () => {
  it("reports Directus's invalid autocomplete at the Vue wrapper call site", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "zmd-directus-autocomplete-"));
    try {
      const wrapper = path.join(root, "v-input.vue");
      const file = path.join(root, "accept-invite.vue");
      await fs.writeFile(path.join(root, "tsconfig.json"), JSON.stringify({
        compilerOptions: { paths: { "@/*": ["./*"] } },
      }));
      // Reduced from Directus routes/accept-invite.vue and components/v-input.vue.
      const source = `<script setup lang="ts">import VInput from "@/v-input.vue";</script>
        <template><VInput autocomplete="password" type="password" /></template>`;
      const component = `<script setup lang="ts">
        interface Props { autocomplete?: string; type?: string }
        const props = withDefaults(defineProps<Props>(), { autocomplete: "off", type: "text" });
        const attributes = {};
        </script>
        <template><div><slot name="input">
          <input v-bind="attributes" :autocomplete="autocomplete" :type="type" />
        </slot></div></template>`;
      await fs.writeFile(wrapper, component);
      const project = new ProjectLinter({ rootDir: root, crossComponentAnalysis: true });
      const findings = async (input: string, linter = project) => {
        await fs.writeFile(file, input);
        return (await linter.lintFile(file, input)).get(file)?.filter(result => result.rule === "validAutocomplete") ?? [];
      };
      assert.deepEqual((await findings(source)).map(({ code, offset }) => ({ code, offset })),
        [{ code: "ZMD033", offset: source.indexOf("<VInput") }]);
      assert.deepEqual(await findings(source.replace('autocomplete="password"', 'autocomplete="new-password"')), []);
      assert.deepEqual(await findings(source.replace("/>", '><template #input><input /></template></VInput>')), []);
      assert.deepEqual(await findings(source.replace("<VInput", "<vi-nput")), []);
      assert.deepEqual(await findings(source, new ProjectLinter({ rootDir: root, crossComponentAnalysis: false })), []);
      await fs.writeFile(wrapper, component.replace('v-bind="attributes" :autocomplete="autocomplete"',
        ':autocomplete="autocomplete" v-bind="attributes"'));
      assert.deepEqual(await findings(source), []);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it("uses the output of React wrappers for checked state and autocomplete", () => {
    const source = `
      const Item = (props) => <li {...props} />;
      const DropdownItem = (props) => <button {...props} aria-checked={props.isActive} />;
      const Input = (props) => <input {...props} />;
      export default () => <ul role="menu">
        <Item role="menuitemcheckbox" aria-label="Email" />
        <DropdownItem role="menuitemcheckbox" aria-label="Strikethrough" isActive />
        <Input autoComplete="password" type="password" />
      </ul>;`;
    const results = lint(source, { filePath: "Menu.tsx" });
    for (const [rule, needle] of [["requireAriaChecked", "<Item"], ["validAutocomplete", "<Input"]]) {
      assert.deepEqual(results.filter(result => result.rule === rule).map(result => result.offset), [source.indexOf(needle)]);
    }
  });

  it("uses linked CSS for dialog names when other visibility rules are disabled", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "zmd-dialog-names-"));
    try {
      const file = path.join(root, "panel.html");
      await fs.writeFile(path.join(root, "panel.css"), ".panel { display: none } .panel.shown { display: block }");
      const source = '<link rel="stylesheet" href="panel.css"><dialog open class="panel"></dialog>'
        + '<dialog open class="panel shown"><h1>Purchase information</h1></dialog>';
      const project = new ProjectLinter({
        rootDir: root, rules: { ariaHiddenFocus: "off", requireAriaWidgetName: "off" },
      });
      const results = (await project.lintFile(file, source)).get(file) ?? [];
      assert.deepEqual(results.filter(result => result.rule === "requireDialogName").map(result => result.offset),
        [source.lastIndexOf("<dialog")]);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});
