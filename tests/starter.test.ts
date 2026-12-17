import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { type Project } from "../apps/web/src/domain";
import { replacementStarter } from "../apps/web/src/starter";

const legacy: Project = JSON.parse(
  readFileSync(
    new URL("./fixtures/legacy-starter.json", import.meta.url),
    "utf8",
  ),
);

test("unchanged legacy starters upgrade regardless of save count", async () => {
  for (const revision of [0, 1, 7, 100]) {
    const project = { ...legacy, revision };
    const replacement = await replacementStarter(project);
    assert.equal(replacement?.name, "The Parable of the Sower");
    assert.equal(replacement?.id, project.id);
    assert.equal(replacement?.revision, revision);
    assert.equal(replacement?.createdAt, project.createdAt);
  }
});

test("legacy starter edits are preserved", async () => {
  const edited = structuredClone(legacy);
  edited.revision = 7;
  edited.nodes[0].blocks[0].text = "My own story.";
  assert.equal(await replacementStarter(edited), undefined);
  const renamed = { ...legacy, name: "My story" };
  assert.equal(await replacementStarter(renamed), undefined);
});
