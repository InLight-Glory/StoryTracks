import test from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import { newProject, newNode, uid } from "../apps/web/src/domain";
import { storyCopy } from "../apps/web/src/graph";
import { hashBytes } from "../apps/web/src/export";
import {
  defaultVersions,
  hasVersions,
  versionPublication,
} from "../apps/web/src/versionPublication";

test("branch publication isolates related stories and shares linked assets across copies", async () => {
  assert.equal(hasVersions(defaultVersions), false);
  const root = newProject("Novel");
  const bytes = Buffer.from("Reference material");
  const hash = await hashBytes(bytes);
  const id = uid();
  root.assets.push({
    id,
    size: bytes.length,
    data: bytes.toString("base64"),
    hash,
    filename: "Doc.txt",
    mediaType: "text/plain",
  });
  root.resources.push({
    id: uid(),
    title: "Reference",
    source: "",
    text: "",
    assetId: id,
    createdAt: root.createdAt,
    include: true,
    kind: "reference",
  });
  root.resources.push({
    id: uid(),
    title: "Interview",
    source: "",
    text: "Witness account",
    createdAt: root.createdAt,
    include: true,
    kind: "historical_transcript",
  });
  const hidden = newNode(root.chapters[0].id, "Suspended scene");
  hidden.suspended = true;
  root.nodes.push(hidden);
  const a = storyCopy(root, "Same", true);
  const b = storyCopy(root, "Same", true);
  const child = storyCopy(a, "Nested", true);
  const independent = storyCopy(child, "Separate", false);
  const projects = [a, root, b, child, independent, newProject("Unrelated")];
  const options = { ...defaultVersions, branches: true };
  const result = await versionPublication(child, projects, false, options);
  const zip = await JSZip.loadAsync(await result.blob.arrayBuffer());
  const files = Object.keys(zip.files);
  assert.equal(files.filter((f) => f.endsWith("Same-st.md")).length, 2);
  assert.equal(files.filter((f) => f.endsWith("-st.md")).length, 4);
  assert.equal(files.filter((f) => f.endsWith("-history.md")).length, 4);
  assert.equal(files.filter((f) => f.endsWith(".txt")).length, 1);
  assert.equal(
    await zip.file("assets/" + hash + ".txt")!.async("string"),
    bytes.toString(),
  );
  for (const file of files.filter((f) => f.endsWith("-st.md"))) {
    const markdown = await zip.file(file)!.async("string");
    assert.doesNotMatch(markdown, /Suspended scene/);
    const prefix = file.startsWith("main/") ? "../" : "../../";
    assert.ok(markdown.includes("(" + prefix + "assets/" + hash + ".txt)"));
    assert.ok(markdown.includes("-history.md)"));
  }
  const all = await versionPublication(child, projects, true, options);
  const full = await JSZip.loadAsync(await all.blob.arrayBuffer());
  assert.match(
    await full.file("main/Nested-st.md")!.async("string"),
    /Suspended scene/,
  );
  await assert.rejects(
    versionPublication({ ...child, revision: 9 }, projects, false, options),
    /changed/,
  );
});

test("branch cycles terminate and missing parents do not connect unrelated stories", async () => {
  const a = newProject("A");
  const b = storyCopy(a, "B", true);
  a.branchOf = b.id;
  const c = newProject("Other");
  c.branchOf = uid();
  const result = await versionPublication(a, [a, b, c], false, {
    ...defaultVersions,
    branches: true,
  });
  const zip = await JSZip.loadAsync(await result.blob.arrayBuffer());
  assert.deepEqual(
    Object.keys(zip.files).filter((f) => f.endsWith(".md")),
    ["main/A-st.md", "branches/story-01/B-st.md"],
  );
});
