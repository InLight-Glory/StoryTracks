import { expect, test } from "@playwright/test";
import { newProject, type Project } from "../../apps/web/src/domain";

test.use({ storageState: { cookies: [], origins: [] } });

test("deleting storytracks-local resets preferences while keeping saved stories", async ({
  page,
  context,
}) => {
  await page.goto("/");
  const tutorial = page.getByRole("dialog", { name: "First-time tutorial" });
  await expect(tutorial).toBeVisible();
  await tutorial.getByRole("button", { name: "Skip tutorial" }).click();
  const project = newProject("My saved story");
  const saved = await page.evaluate(async (project) => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("storytracks-v1", 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const projects = await new Promise<Project[]>((resolve, reject) => {
      const transaction = database.transaction("projects", "readwrite");
      const store = transaction.objectStore("projects");
      store.put(project);
      const read = store.getAll();
      transaction.oncomplete = () => resolve(read.result);
      transaction.onerror = () => reject(transaction.error);
    });
    database.close();
    localStorage.setItem("storytracks-theme", "night");
    localStorage.setItem(
      "storytracks-font-sizes",
      JSON.stringify({ titles: 40 }),
    );
    localStorage.setItem(
      "storytracks-font-family",
      JSON.stringify({ current: "Arial", default: "Arial", recent: ["Arial"] }),
    );
    localStorage.setItem("storytracks-hidden", JSON.stringify([project.id]));
    localStorage.setItem(
      `storytracks-ui-${project.id}`,
      JSON.stringify({ left: false }),
    );
    localStorage.setItem("unrelated-preference", "keep");
    return projects;
  }, project);
  await page.reload();
  await expect(
    page.getByRole("button", { name: "My projects", exact: true }),
  ).toBeVisible();
  await expect(tutorial).toHaveCount(0);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "night");
  const marker = (await context.cookies()).find(
    (cookie) => cookie.name === "storytracks-local",
  );
  expect(marker?.expires).toBeGreaterThan(Date.now() / 1000);
  await context.clearCookies({ name: "storytracks-local" });
  await page.reload();
  await expect(tutorial).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "coffee");
  await tutorial.getByRole("button", { name: "Skip tutorial" }).click();
  await expect(
    page.getByRole("button", { name: "New project", exact: true }),
  ).toBeVisible();
  const result = await page.evaluate(async (id) => {
    const projects = await new Promise<Project[]>((resolve, reject) => {
      const request = indexedDB.open("storytracks-v1", 1);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const database = request.result;
        const read = database
          .transaction("projects")
          .objectStore("projects")
          .getAll();
        read.onsuccess = () => {
          database.close();
          resolve(read.result);
        };
        read.onerror = () => reject(read.error);
      };
    });
    return {
      projects,
      last: localStorage.getItem("storytracks-last"),
      view: localStorage.getItem(`storytracks-ui-${id}`),
      font: JSON.parse(localStorage.getItem("storytracks-font-family")!)
        .current,
      titleSize: JSON.parse(localStorage.getItem("storytracks-font-sizes")!)
        .titles,
      hidden: localStorage.getItem("storytracks-hidden"),
      unrelated: localStorage.getItem("unrelated-preference"),
    };
  }, project.id);
  expect(result).toEqual({
    projects: saved,
    last: null,
    view: null,
    font: "Verdana",
    titleSize: 32,
    hidden: "[]",
    unrelated: "keep",
  });
  expect(
    (await context.cookies()).some(
      (cookie) => cookie.name === "storytracks-local",
    ),
  ).toBe(true);
});

test("PHP sign-in resets preferences when the local cookie is deleted", async ({
  page,
  context,
}) => {
  await page.addInitScript(() => {
    window.STORYTRACKS_PHP = true;
  });
  await page.route("**/api.php?action=session", (route) =>
    route.fulfill({ json: { authenticated: false } }),
  );
  await page.goto("/");
  await expect(page.getByLabel("Password")).toBeVisible();
  await page.evaluate(() => {
    localStorage.setItem("storytracks-theme", "night");
    localStorage.setItem("storytracks-tutorial-v1", "completed");
  });
  await context.clearCookies({ name: "storytracks-local" });
  await page.reload();
  await expect(page.getByLabel("Password")).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "coffee");
  expect(
    await page.evaluate(() => localStorage.getItem("storytracks-tutorial-v1")),
  ).toBeNull();
});
