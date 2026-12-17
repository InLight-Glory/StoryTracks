import { test, expect } from "@playwright/test";
import { newChapter, newNode, newProject } from "../../apps/web/src/domain";
import { createRequire } from "node:module";
const JSZip = createRequire(import.meta.url)("jszip");

test("a large graph opens at a readable scale and can find and move its last node", async ({
  page,
}) => {
  const book = newProject("Large graph");
  for (let i = 0; i < 100; i++) {
    const chapter = newChapter(book.sections[0].id, "Section " + (i + 1));
    book.chapters.push(chapter);
    for (let j = 0; j < 20; j++)
      book.nodes.push(newNode(chapter.id, "Moment " + (i * 20 + j + 1)));
  }
  const zip = new JSZip();
  zip.file("project.json", JSON.stringify(book));
  await page.goto("/");
  await page.getByRole("button", { name: "My projects", exact: true }).click();
  await page
    .locator('input[type="file"]')
    .first()
    .setInputFiles({
      name: "Long.storytracks",
      mimeType: "application/zip",
      buffer: await zip.generateAsync({ type: "nodebuffer" }),
    });
  await expect(page.locator(".breadcrumb")).toContainText(book.name);
  await page.getByRole("button", { name: "Graph view", exact: true }).click();
  const search = page.getByLabel("Search graph");
  await search.fill("Moment 2000");
  await search.press("Enter");
  const selected = page.locator('.graph-card[aria-pressed="true"]');
  await expect(selected).toContainText("Moment 2000");
  await expect(selected).toBeInViewport();
  expect((await selected.boundingBox())!.width).toBeGreaterThan(140);
  await page
    .getByRole("combobox", { name: "Move to chapter", exact: true })
    .selectOption(book.chapters[0].id);
  await expect(page.getByLabel("Graph snapshots")).toHaveValue("1");
  await expect(
    page.getByRole("combobox", { name: "Move to chapter", exact: true }),
  ).toHaveValue(book.chapters[0].id);
});

test("outline folds independently and graph saves, restores, branches and promotes", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const graph = page.getByRole("dialog", { name: "Graph view" });
  const g = (name: string) => graph.getByRole("button", { name, exact: true });
  await button("Collapse all chapters").click();
  await expect(page.locator(".outline-node")).toHaveCount(0);
  await button("Collapse all parts").click();
  await expect(page.locator(".chapter-group")).toHaveCount(0);
  await page.reload();
  await button("Expand all parts").click();
  await expect(page.locator(".chapter-group").first()).toBeVisible();
  await expect(page.locator(".outline-node")).toHaveCount(0);
  await button("Expand all chapters").click();
  await expect(page.locator(".outline-node").first()).toBeVisible();
  await button("Graph view").click();
  const first = graph.locator('[data-level="node"]').first();
  await expect(first).toBeVisible();
  const box = (await first.boundingBox())!;
  await page.mouse.move(box.x + 10, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x - 70, box.y + 25, { steps: 5 });
  await page.mouse.up();
  await expect(graph.getByLabel("Graph snapshots")).toHaveValue("1");
  await g("+ Part").click();
  await g("+ Chapter").click();
  await g("+ Node").click();
  await g("Rename / edit").click();
  await graph.getByLabel("Card title").fill("A different ending");
  await graph.getByLabel("First text block").fill("A new beginning");
  await g("Save card").click();
  await g("Copy").click();
  const changed = graph
    .locator(".graph-card")
    .filter({ hasText: "A different ending" });
  await expect(changed).toHaveCount(2);
  await g("Trash").click();
  await expect(changed).toHaveCount(1);
  await g("Undo").click();
  await expect(changed).toHaveCount(2);
  await g("Redo").click();
  await expect(changed).toHaveCount(1);
  await g("Close").click();
  await expect(page.locator(".outline-tree")).not.toContainText("New part");
  await page.reload();
  await button("Graph view").click();
  await expect(changed).toHaveCount(1);
  await g("Branch").click();
  await graph.getByLabel("New story name").fill("Alternative");
  await g("Create branch").click();
  await expect(page.locator(".breadcrumb")).toContainText(
    "Branch · Alternative",
  );
  await expect(page.locator(".outline-tree")).toContainText(
    "A different ending",
  );
  await button("Project menu").click();
  await button("Save as main story").click();
  await page.getByLabel("New story name").fill("Finished work");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Save as main story" })
    .click();
  await expect(page.locator(".breadcrumb")).toContainText("Finished work");
  await expect(page.locator(".breadcrumb")).not.toContainText("Branch");
  await button("My projects").click();
  await expect(page.locator(".project-card")).toHaveCount(3);
  await page.locator(".project-cover").filter({ hasText: "Parable" }).click();
  await expect(page.locator(".outline-tree")).not.toContainText("New part");
  await button("Graph view").click();
  await g("Replace story").click();
  await g("Confirm replacement").click();
  await expect(page.locator(".outline-tree")).toContainText(
    "A different ending",
  );
  await button("Graph view").click();
  await graph.getByLabel("Graph snapshots").selectOption("0");
  await expect(changed).toHaveCount(0);
  await g("Replace story").click();
  await g("Confirm replacement").click();
  await expect(graph).toHaveCount(0);
  await expect(page.locator(".outline-tree")).not.toContainText("New part");
  expect(errors).toEqual([]);
});

test("desktop launch uses archive validation, bypasses the starter and prompts on conflict", async ({
  page,
}) => {
  const story = newProject("Opened from Windows");
  story.nodes.push(newNode(story.chapters[0].id, "Launch node", "Test"));
  const zip = new JSZip();
  zip.file("project.json", JSON.stringify(story));
  const archive = await zip.generateAsync({ type: "base64" });
  await page.addInitScript((bytes: string) => {
    localStorage.removeItem("storytracks-tutorial-v1");
    Object.assign(window, {
      __TAURI_INTERNALS__: {
        invoke: async (cmd: string, args: any) => {
          const projects = JSON.parse(
            localStorage.getItem("desktop-test") ?? "[]",
          );
          if (cmd === "take_launch_archive")
            return Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0)).buffer;
          if (cmd === "list_projects") return projects;
          if (cmd === "list_system_fonts") return [];
          if (cmd === "save_project") {
            const saved = { ...args.project, revision: 1 };
            localStorage.setItem(
              "desktop-test",
              JSON.stringify([...projects, saved]),
            );
            return saved;
          }
          throw new Error(cmd);
        },
      },
    });
  }, archive);
  await page.goto("/");
  await expect(page.locator(".breadcrumb")).toContainText(story.name);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.reload();
  await page.getByRole("button", { name: "Import a copy" }).click();
  await expect(page.locator(".breadcrumb")).toContainText(
    story.name + " (copy)",
  );
  expect(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem("desktop-test")!).length,
    ),
  ).toBe(2);
});
