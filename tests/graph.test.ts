import test from "node:test";
import assert from "node:assert/strict";
import {
  clone,
  newProject,
  validateProject,
  getItem,
} from "../apps/web/src/domain";
import { archiveBlob, readArchive } from "../apps/web/src/export";
import {
  addCard,
  arrange,
  dividers,
  presetFor,
  editCard,
  changeCard,
  layout,
  storyCopy,
  connections,
} from "../apps/web/src/graph";
import {
  appendFrame,
  adjacent,
  resumeWriting,
} from "../apps/web/src/graphHistory";

test("structure presets place unequal parts without changing reading order or numbering", () => {
  const p = newProject("Presets");
  const first = p.sections[0].id;
  const extra = addCard(p, "chapter", first);
  for (let i = 0; i < 7; i++) addCard(p, "node", extra);
  addCard(p, "part", "");
  const third = addCard(p, "part", "");
  addCard(p, "chapter", third);
  const original = layout(p);
  for (const preset of [
    "row-asc",
    "row-desc",
    "column-asc",
    "column-desc",
  ] as const) {
    arrange(p, layout(p), preset);
    const cards = layout(p);
    assert.deepEqual(
      cards.map((c) => [c.id, c.number]),
      original.map((c) => [c.id, c.number]),
    );
    const axis = preset.startsWith("column") ? "y" : "x";
    const [a, b, c] = cards
      .filter((c) => c.level === "part")
      .map((c) => c[axis]);
    assert.ok(preset.endsWith("asc") ? a < b && b < c : a > b && b > c);
    const lines = dividers(cards, preset);
    assert.equal(lines.length, 2);
    for (const l of lines) {
      for (const card of cards) {
        if (axis === "x") assert.ok(l.x1 < card.x || l.x1 > card.x + 212);
        else assert.ok(l.y1 < card.y || l.y1 > card.y + 82);
      }
    }
  }
  const before = layout(p);
  arrange(p, before, "free", { id: first, delta: { x: 62, y: 17 } });
  assert.equal(presetFor(p), "free");
  assert.deepEqual(dividers(layout(p), "free"), []);
  assert.equal(layout(p)[3].x, before[3].x + 62);
  assert.equal(layout(p).at(-1)!.y, before.at(-1)!.y);
  const branch = storyCopy(p, "Copy", true);
  assert.deepEqual(
    layout(branch).map((c) => [c.x, c.y]),
    layout(p).map((c) => [c.x, c.y]),
  );
  arrange(p, layout(p), "row-asc");
  assert.deepEqual(layout(p), original);
});

test("canvas writing carries compatible edits and preserves conflicting versions separately", () => {
  const base = newProject("Canvas");
  const id = addCard(base, "node", base.chapters[0].id);
  const draft = clone(base),
    live = clone(base);
  addCard(draft, "part", "");
  editCard(live, id, "Live", "Written on the canvas");
  const merged = resumeWriting(base, live, draft)!;
  assert.equal(merged.sections.length, 2);
  assert.equal(merged.nodes[0].blocks[0].text, "Written on the canvas");
  editCard(draft, id, "Draft", "Different text");
  assert.equal(resumeWriting(base, live, draft), undefined);
  assert.equal(draft.nodes[0].title, "Draft");
  assert.equal(live.nodes[0].title, "Live");
});

test("graph changes parentage, order, copies and trash through normal story rules", () => {
  const p = newProject("Graph");
  const ch = p.chapters[0],
    part = p.sections[0];
  const other = addCard(p, "part", "");
  const chapter = addCard(p, "chapter", other);
  const id = addCard(p, "node", ch.id);
  editCard(p, id, "Forest", "Juniper and maple");
  changeCard(p, id, "move", chapter);
  assert.equal(p.nodes[0].chapterId, chapter);
  changeCard(p, chapter, "move", part.id);
  changeCard(p, chapter, "up");
  assert.equal(p.chapters[0].id, chapter);
  changeCard(p, other, "up");
  assert.equal(p.sections[0].id, other);
  const copied = changeCard(p, part.id, "copy");
  assert.equal(p.chapters.filter((c) => c.sectionId === copied).length, 2);
  assert.equal(p.nodes.length, 2);
  const chapterCopy = changeCard(p, chapter, "copy");
  assert.ok(p.nodes.find((n) => n.chapterId === chapterCopy));
  changeCard(p, part.id, "remove");
  assert.equal(layout(p).filter((c) => c.level === "node").length, 1);
  getItem(p, copied)!.locked = true;
  assert.throws(() => editCard(p, p.nodes[1].id, "Blocked"), /locked/);
  assert.throws(() => changeCard(p, copied, "remove"), /locked/);
  validateProject(p);
});

test("branch identities and layout survive an archive and a standalone save", async () => {
  const p = newProject("Root");
  p.graphLayout = [{ ownerId: p.chapters[0].id, x: 335, y: -18 }];
  const branch = storyCopy(p, "Alternate", true);
  assert.equal(branch.branchOf, p.id);
  assert.notEqual(branch.id, p.id);
  assert.notEqual(branch.chapters[0].id, p.chapters[0].id);
  const { blob, filename } = await archiveBlob(branch);
  const imported = await readArchive(new File([blob], filename));
  assert.equal(imported.branchOf, p.id);
  assert.equal(imported.graphLayout![0].ownerId, imported.chapters[0].id);
  const main = storyCopy(imported, "Released", false);
  assert.equal(main.branchOf, undefined);
  assert.equal(layout(main)[1].x, 335);
  assert.equal(imported.name, "Alternate");
  assert.equal(p.name, "Root");
});

test("suggestions count distinct evidence from node text, excluding common words", () => {
  const p = newProject("Links");
  for (const [title, body] of [
    ["Scene", "there there amber amber juniper"],
    ["Scene", "there amber juniper"],
    ["Scene", "there amber maple"],
    ["Scene", "there elm juniperwood"],
  ]) {
    editCard(p, addCard(p, "node", p.chapters[0].id), title, body);
  }
  const cards = layout(p);
  assert.deepEqual(
    connections(cards, p.nodes[0].id, 1).map((x) => x.shared),
    [["juniper"]],
  );
  assert.deepEqual(connections(cards, p.nodes[0].id, 2), []);
});

test("timeline keeps the source, preserves alternatives and undoes to the actual parent", () => {
  const p = newProject("Versions");
  let history = appendFrame(p, "Start");
  const original = clone(history);
  for (let i = 0; i < 46; i++) history = appendFrame(p, "Edit " + i, history);
  assert.equal(history.frames.length, 40);
  assert.equal(history.frames[0].id, original.base);
  history = appendFrame(p, "Variant", { ...history, cursor: 5 });
  assert.equal(history.frames[adjacent(history)].label, "Edit 11");
  assert.equal(history.frames[38].label, "Edit 45");
  assert.equal(adjacent({ ...history, cursor: adjacent(history) }, true), 39);
  const saved = appendFrame(
    { ...p, revision: 2 },
    "New revision",
    history,
    true,
  );
  assert.equal(saved.frames[adjacent(saved)].id, original.base);
});
