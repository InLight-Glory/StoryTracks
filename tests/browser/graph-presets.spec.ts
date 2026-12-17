import { test, expect } from "@playwright/test";
import {
  newChapter,
  newProject,
  newSection,
  newNode,
} from "../../apps/web/src/domain";
import { createRequire } from "node:module";
const JSZip = createRequire(import.meta.url)("jszip");

test("presets, freeform, Go to node, outline controls and writing share one draft", async ({
  page,
}) => {
  test.setTimeout(60000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const p = newProject("Test board");
  const second = newSection("Part two"),
    ch = newChapter(second.id, "Second chapter");
  p.sections.push(second);
  p.chapters.push(ch);
  p.nodes.push(
    newNode(p.chapters[0].id, "Start", "Beginning"),
    newNode(ch.id, "Finish", "End"),
  );
  const zip = new JSZip();
  zip.file("project.json", JSON.stringify(p));
  await page.goto("/");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("My projects").click();
  await page
    .locator('input[type="file"]')
    .first()
    .setInputFiles({
      name: "Test.storytracks",
      mimeType: "application/zip",
      buffer: await zip.generateAsync({ type: "nodebuffer" }),
    });
  await expect(page.locator(".breadcrumb")).toContainText("Test board");
  await button("Graph view").click();
  const graph = page.locator(".graph-dialog");
  const g = (name: string) => graph.getByRole("button", { name, exact: true });
  const preset = graph.getByLabel("Structure preset");
  const card = (id: string) => graph.locator('[data-card="' + id + '"]');
  const first = card(p.sections[0].id),
    last = card(second.id);
  const coords = async () =>
    graph
      .locator(".graph-card")
      .evaluateAll((els) =>
        els.map((el) => ({
          x: (el as HTMLElement).offsetLeft,
          y: (el as HTMLElement).offsetTop,
        })),
      );
  for (const mode of ["row-desc", "column-asc", "column-desc", "row-asc"]) {
    await preset.selectOption(mode);
    await expect(preset).toHaveValue(mode);
    await expect(graph.locator(".graph-divider")).toHaveCount(1);
    const [a, , , b] = await coords();
    const vertical = mode.startsWith("column");
    expect(vertical ? a.x === b.x : a.y === b.y).toBeTruthy();
    expect(vertical ? a.y < b.y : a.x < b.x).toBe(mode.endsWith("asc"));
    await expect(first).toContainText("part 01");
    await expect(last).toContainText("part 02");
  }
  const before = await coords();
  const box = (await last.boundingBox())!;
  await page.mouse.move(box.x + 10, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x - 100, box.y + 80, { steps: 4 });
  await page.mouse.up();
  await expect(preset).toHaveValue("free");
  const after = await coords();
  expect(after[0]).toEqual(before[0]);
  expect(after[3].x).toBeLessThan(before[3].x);
  expect(after[4].x - before[4].x).toBe(after[3].x - before[3].x);
  await expect(graph.locator(".graph-divider")).toHaveCount(0);
  await page.reload();
  await button("Graph view").click();
  await expect(preset).toHaveValue("free");
  expect(await coords()).toEqual(after);
  await card(p.nodes[1].id).click();
  await g("Write in graph").click();
  await graph.getByLabel("Text block 1").fill("Draft end");
  await g("Add text block").click();
  await graph.getByLabel("Text block 2").fill("Later.");
  await g("Save to draft").click();
  await expect(graph.locator(".graph-excerpt")).toContainText("Draft end");
  await card(p.nodes[0].id).dblclick();
  await expect(graph).toHaveCount(0);
  await page.locator(".node-text-input").fill("Edited on canvas");
  await button("Done").click();
  await button("Graph view").click();
  await expect(preset).toHaveValue("free");
  await expect(graph.locator(".graph-excerpt")).toContainText(
    "Edited on canvas",
  );
  expect(await coords()).toEqual(after);
  await card(p.nodes[1].id).click();
  await expect(graph.locator(".graph-excerpt")).toContainText("Draft end");
  await g("Go to node").click();
  await expect(graph.getByLabel("Text block 2")).toHaveValue("Later.");
  await graph.getByRole("button", { name: "Close dialog" }).click();
  await g("Outline").click();
  await g("Collapse all chapters").click();
  await expect(
    graph.locator(".graph-outline-tree [data-level=node]"),
  ).toHaveCount(0);
  await g("Expand all chapters").click();
  await g("Organize").click();
  await graph.getByLabel("Organize item type").selectOption("sections");
  await graph.getByLabel("Select part Part two").check();
  await graph
    .locator(".outline-organizer")
    .getByRole("button", { name: "Move up" })
    .click();
  await expect(last).toContainText("part 01");
  await g("Done organizing").click();
  await g("Find").click();
  await graph.getByLabel("Find text", { exact: true }).fill("Later.");
  await expect(graph.locator(".find-workspace")).toContainText("1 match");
  await g("Close dialog").click();
  await g("Project guide").click();
  await expect(graph.locator(".planning-workspace")).toBeVisible();
  await g("Close dialog").click();
  await preset.selectOption("column-desc");
  await expect(graph.locator(".graph-divider")).toHaveCount(1);
  await g("Card").click();
  await g("Close").click();
  await expect(
    page.locator(".outline-tree .section-label").first(),
  ).toContainText("Part one");
  expect(errors).toEqual([]);
});
