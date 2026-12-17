import {
  active,
  assertEditable,
  duplicateProject,
  effective,
  getItem,
  moveItem,
  newChapter,
  newNode,
  newSection,
  nodeTitle,
  resolvedBlocks,
  setState,
  textBlock,
  validateProject,
  type Item,
  type Project,
} from "./domain";
import { organize } from "./organize";

export type Point = { x: number; y: number };
export type Level = "part" | "chapter" | "node";
export type Card = Point & {
  id: string;
  parent: string;
  title: string;
  level: Level;
  number: number;
  locked: boolean;
  suspended: boolean;
  body: string;
};
export const width = 212,
  height = 82;
export const parentId = (item: Item) =>
  "chapterId" in item
    ? item.chapterId
    : "sectionId" in item
      ? item.sectionId
      : "";
export const levelOf = (item: Item): Level =>
  "chapterId" in item ? "node" : "sectionId" in item ? "chapter" : "part";

export const presets = {
  "row-asc": "Row · Ascending",
  "row-desc": "Row · Descending",
  "column-asc": "Column · Ascending",
  "column-desc": "Column · Descending",
  free: "Freeform",
} as const;
export type Preset = keyof typeof presets;
export function presetFor(p: Project): Preset {
  return p.graphPreset ?? (p.graphLayout?.length ? "free" : "row-asc");
}

// Keep the array in manuscript order. Only the part origins are reversed.
export function layout(p: Project) {
  const preset = presetFor(p);
  const vertical = preset.startsWith("column");
  const pins = new Map(p.graphLayout?.map((pos) => [pos.ownerId, pos]));
  const cards: Card[] = [];
  const placed = new Map<string, Card>();
  const occupied = Array.from(pins.values());
  let partNo = 0,
    chapterNo = 0;
  function add(item: Item, number: number, x: number, y: number) {
    const pin = preset === "free" ? pins.get(item.id) : undefined;
    if (preset === "free" && !pin) {
      const owner = placed.get(parentId(item));
      if (owner) {
        x = owner.x + (levelOf(item) === "node" ? 24 : 0);
        y = owner.y + 136;
      }
      for (let i = 0; i <= occupied.length; i++) {
        const clash = occupied.find(
          (c) =>
            Math.abs(c.x - x) < width + 12 && Math.abs(c.y - y) < height + 12,
        );
        if (!clash) break;
        y = clash.y + 108;
      }
      occupied.push({ ownerId: item.id, x, y });
    }
    cards.push({
      id: item.id,
      parent: parentId(item),
      level: levelOf(item),
      number,
      x: pin?.x ?? x,
      y: pin?.y ?? y,
      locked: effective(p, item, "locked"),
      suspended: effective(p, item, "suspended"),
      title:
        "chapterId" in item
          ? nodeTitle(p, item)
          : item.title || "Untitled " + levelOf(item),
      body:
        "chapterId" in item
          ? resolvedBlocks(p, item)
              .filter((b) => b.type === "text")
              .map((b) => b.text)
              .join("\n\n")
          : "",
    });
    placed.set(item.id, cards[cards.length - 1]);
  }
  const groups = new Map<string, Project["nodes"]>();
  for (const node of p.nodes) {
    if (node.trashed) continue;
    const group = groups.get(node.chapterId) ?? [];
    group.push(node);
    groups.set(node.chapterId, group);
  }
  const parts = p.sections
    .filter((s) => !s.trashed)
    .map((part) => {
      const chapters = p.chapters.filter(
        (ch) => ch.sectionId === part.id && !ch.trashed,
      );
      const rows = chapters.reduce(
        (max, c) => Math.max(max, groups.get(c.id)?.length ?? 0),
        0,
      );
      const span = Math.max(0, chapters.length - 1) * 272;
      const bottom = rows
        ? 266 + (rows - 1) * 108 + height
        : chapters.length
          ? 136 + height
          : height;
      return { part, chapters, span, bottom, x: 0, y: 0 };
    });
  let offset = 0;
  for (const group of preset.endsWith("desc") ? [...parts].reverse() : parts) {
    if (vertical) {
      group.y = offset;
      group.x = -group.span / 2;
      offset += group.bottom + 112;
    } else {
      group.x = offset;
      offset += group.span + width + 24 + 96;
    }
  }
  for (const { part, chapters, span, x: left, y } of parts) {
    add(part, ++partNo, left + span / 2, y);
    for (const [index, ch] of chapters.entries()) {
      const x = left + index * 272;
      add(ch, ++chapterNo, x, y + 136);
      groups
        .get(ch.id)
        ?.forEach((node, i) => add(node, i + 1, x + 24, y + 266 + i * 108));
    }
  }
  return cards;
}

export function dividers(cards: Card[], preset: Preset) {
  if (preset === "free") return [];
  const bounds: { left: number; top: number; right: number; bottom: number }[] =
    [];
  let left = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  for (const c of cards) {
    if (c.level === "part")
      bounds.push({
        left: c.x,
        top: c.y,
        right: c.x + width,
        bottom: c.y + height,
      });
    const group = bounds[bounds.length - 1];
    group.left = Math.min(group.left, c.x);
    group.right = Math.max(group.right, c.x + width);
    group.bottom = Math.max(group.bottom, c.y + height);
    left = Math.min(left, group.left);
    right = Math.max(right, group.right);
    bottom = Math.max(bottom, group.bottom);
  }
  if (preset.endsWith("desc")) bounds.reverse();
  return bounds.slice(1).map((group, i) => {
    const y = (bounds[i].bottom + group.top) / 2;
    const x = (bounds[i].right + group.left) / 2;
    return preset.startsWith("column")
      ? { x1: left - 28, x2: right + 28, y1: y, y2: y }
      : { x1: x, x2: x, y1: -28, y2: bottom + 28 };
  });
}

export function dragGroup(cards: Card[], id: string) {
  const ids = new Set([id]);
  for (const c of cards) if (ids.has(c.parent)) ids.add(c.id);
  return ids;
}
export function arrange(
  p: Project,
  cards: Card[],
  preset: Preset,
  drag?: { id: string; delta: Point },
) {
  p.graphPreset = preset;
  if (preset !== "free") {
    delete p.graphLayout;
    return;
  }
  const moving = drag && dragGroup(cards, drag.id);
  p.graphLayout = cards.map((c) => {
    const delta = drag && moving?.has(c.id) ? drag.delta : { x: 0, y: 0 };
    return { ownerId: c.id, x: c.x + delta.x, y: c.y + delta.y };
  });
}

// Local, explainable suggestions for the selected card only. Ignore common
// words and boilerplate, and count each shared term once per node.
const ignore = new Set(
  "that this these those then there they their them with from your have into what when where which said were will would could should about after before while only just more some been than also story node untitled scene".split(
    " ",
  ),
);
export function connections(cards: Card[], selected: string, minimum: number) {
  const nodes = cards.filter((c) => c.level === "node");
  const counts = new Map<string, number>();
  const indexed = nodes.map((card) => {
    const terms = new Set(
      (card.title + " " + card.body)
        .toLowerCase()
        .match(/[\p{L}]{4,}/gu)
        ?.filter((w) => !ignore.has(w)),
    );
    terms.forEach((w) => counts.set(w, (counts.get(w) ?? 0) + 1));
    return { card, terms };
  });
  const origin = indexed.find((n) => n.card.id === selected);
  if (!origin) return [];
  return indexed
    .filter((n) => n !== origin)
    .map(({ card, terms }) => {
      const shared = [...terms]
        .filter(
          (t) =>
            origin.terms.has(t) &&
            counts.get(t)! <= Math.max(2, nodes.length * 0.6),
        )
        .sort((a, b) => counts.get(a)! - counts.get(b)!);
      return { card, shared };
    })
    .filter((link) => link.shared.length >= minimum)
    .sort((a, b) => b.shared.length - a.shared.length)
    .slice(0, 12);
}

export function addCard(p: Project, level: Level, parent: string) {
  if (level !== "part") {
    const owner = getItem(p, parent);
    if (
      !owner ||
      !active(p, owner, true) ||
      levelOf(owner) !== (level === "node" ? "chapter" : "part")
    )
      throw new Error("Select a parent first.");
    assertEditable(p, owner);
  }
  if (level === "part") {
    const item = newSection("New part");
    p.sections.push(item);
    return item.id;
  }
  if (level === "chapter") {
    const item = newChapter(parent, "New chapter");
    p.chapters.push(item);
    return item.id;
  }
  const item = newNode(parent, "New node");
  p.nodes.push(item);
  return item.id;
}

export function changeCard(
  p: Project,
  id: string,
  action: "copy" | "remove" | "up" | "down" | "move",
  target = "",
) {
  const item = getItem(p, id)!;
  if (action === "remove") {
    setState(p, id, "trashed", true);
    return parentId(item);
  }
  if (action === "copy") {
    const kind =
      "chapterId" in item
        ? "nodes"
        : "sectionId" in item
          ? "chapters"
          : "sections";
    return organize(p, kind, [id], "copy", parentId(item))[0];
  }
  if (action === "move") moveItem(p, id, 0, target);
  else moveItem(p, id, action === "up" ? -1 : 1);
  return id;
}

export function editCard(p: Project, id: string, title: string, body?: string) {
  const item = getItem(p, id)!;
  assertEditable(p, item);
  if ("chapterId" in item) {
    if (item.templateId)
      throw new Error("Detach this template before editing it.");
    if (body !== undefined) {
      const block = item.blocks.find((b) => b.type === "text");
      if (block) block.text = body;
      else if (body) item.blocks.push(textBlock(body));
    }
  }
  item.title = title;
}

export function storyCopy(source: Project, name: string, branch: boolean) {
  const copy = duplicateProject(source);
  copy.name = name.trim();
  if (branch) copy.branchOf = source.id;
  else delete copy.branchOf;
  return validateProject(copy);
}
