import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { newProject, newNode } from "../../apps/web/src/domain";
const JSZip = createRequire(import.meta.url)("jszip");

test("Publish opts in per download and reads retained versions without moving the graph cursor", async ({
  page,
}) => {
  test.setTimeout(60000);
  const p = newProject("First book");
  p.nodes.push(newNode(p.chapters[0].id, "A moment", "Ordinary prose"));
  const backup = new JSZip();
  backup.file("project.json", JSON.stringify(p));
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await page.goto("/");
  await button("My projects").click();
  await page
    .locator('input[type="file"]')
    .first()
    .setInputFiles({
      name: "test.storytracks",
      mimeType: "application/zip",
      buffer: await backup.generateAsync({ type: "nodebuffer" }),
    });
  await expect(page.locator(".breadcrumb")).toContainText(p.name);
  const g = page.getByRole("dialog", { name: "Graph view" });
  const act = (name: string) =>
    g.getByRole("button", { name, exact: true }).click();
  await button("Graph view").click();
  await act("+ Part");
  await act("Branch");
  await g.getByLabel("New story name").fill("Second ending");
  await act("Create branch");
  await expect(page.locator(".breadcrumb")).toContainText("Second ending");
  await button("Graph view").click();
  await act("+ Node");
  await act("Rename / edit");
  await g.getByLabel("Card title").fill("Draft only");
  await act("Save card");
  await act("Undo");
  await expect(g.getByLabel("Graph snapshots")).toHaveValue("1");
  await act("Close");

  const labels = [
    "Include all revisions",
    "Include all branches",
    "Include version history",
  ];
  // Check all eight combinations. Reopen after every download.
  for (const mask of [7, 0, 1, 2, 4, 3, 5, 6]) {
    await button("Publish").click();
    for (const [index, name] of labels.entries()) {
      const box = page.getByRole("checkbox", { name, exact: true });
      await expect(box).not.toBeChecked();
      if (mask & (1 << index)) await box.check();
    }
    const wait = page.waitForEvent("download");
    await button("Export storytrack").click();
    const download = await wait;
    const data = readFileSync(await download.path());
    if (!mask) {
      expect(download.suggestedFilename()).toBe("Second ending-st.md");
      expect(data.toString()).toContain("Ordinary prose");
      expect(data.toString()).not.toContain("Draft only");
      continue;
    }
    expect(download.suggestedFilename()).toBe("Second ending-versions.zip");
    const zip = await JSZip.loadAsync(data);
    const files = Object.keys(zip.files);
    expect(
      await zip.file("main/Second ending-st.md").async("string"),
    ).not.toContain("Draft only");
    expect(files.filter((f) => /^branches\/.*-st\.md$/.test(f))).toHaveLength(
      mask & 2 ? 1 : 0,
    );
    expect(
      files.filter((f) => /^revisions\/main\/.*-st\.md$/.test(f)),
    ).toHaveLength(mask & 1 ? 3 : 0);
    expect(
      files.filter((f) => /^revisions\/story-01\/.*-st\.md$/.test(f)),
    ).toHaveLength((mask & 3) === 3 ? 2 : 0);
    if (mask & 1)
      expect(
        await zip.file("revisions/main/03/Second ending-st.md").async("string"),
      ).toContain("Draft only");
    expect(files.includes("version-history.md")).toBe(Boolean(mask & 4));
    if (mask & 4) {
      const history = await zip.file("version-history.md").async("string");
      expect(history).toContain("branch of story-01");
      expect(history).toContain("First book");
      expect(history).toContain("from snapshot 02");
      expect(history).not.toContain("Ordinary prose");
      expect(history).not.toContain("Draft only");
    }
  }
  await button("Graph view").click();
  await expect(g.getByLabel("Graph snapshots")).toHaveValue("1");
  await expect(g.getByLabel("Graph snapshots").locator("option")).toHaveCount(
    3,
  );
});
