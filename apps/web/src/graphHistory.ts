import { uid, validateProject, type Project } from "./domain";

// A base contains the whole saved story once. Only editable layers vary.
type Layers = Pick<
  Project,
  | "sections"
  | "chapters"
  | "nodes"
  | "notes"
  | "annotations"
  | "graphLayout"
  | "graphPreset"
  | "description"
  | "resources"
  | "workbook"
>;
export function graphLayers(p: Project): Layers {
  const {
    sections,
    chapters,
    nodes,
    notes,
    annotations,
    graphLayout,
    graphPreset,
    description,
    resources,
    workbook,
  } = p;
  return {
    sections,
    chapters,
    nodes,
    notes,
    annotations,
    graphLayout,
    graphPreset,
    description,
    resources,
    workbook,
  };
}
type Frame = {
  id: string;
  base: string;
  label: string;
  time: number;
  parent?: string;
};
export type Timeline = {
  token: string;
  revision: number;
  updatedAt: string;
  base: string;
  frames: Frame[];
  cursor: number;
};
export type Draft = { timeline: Timeline; project: Project };
export const graphSnapshotLimit = 40;
let connection: Promise<IDBDatabase> | undefined;
function database() {
  return (connection ??= new Promise((resolve, reject) => {
    const req = indexedDB.open("storytracks-graph-v1", 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("timelines");
      req.result.createObjectStore("frames");
    };
    req.onerror = () => reject(req.error);
    req.onsuccess = () => resolve(req.result);
  }));
}

function read<T>(db: IDBDatabase, store: string, key: IDBValidKey) {
  return new Promise<T>((resolve, reject) => {
    const req = db.transaction(store).objectStore(store).get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function retained(t: Timeline) {
  return new Set(t.frames.flatMap((f) => [f.id, f.base]));
}

async function persist(
  projectId: string,
  previous?: Timeline,
  next?: Timeline,
  frame?: Project | Layers,
) {
  const db = await database();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(["timelines", "frames"], "readwrite");
    const timelines = tx.objectStore("timelines"),
      frames = tx.objectStore("frames");
    const req = timelines.get(projectId);
    tx.oncomplete = () => resolve();
    tx.onabort = () =>
      reject(
        tx.error ??
          new Error(
            "Graph changed in another window. Close and reopen Graph view.",
          ),
      );
    req.onsuccess = () => {
      const current: Timeline | undefined = req.result;
      if (!next) {
        timelines.delete(projectId);
        frames.delete(IDBKeyRange.bound([projectId], [projectId, []]));
        return;
      }
      if (current?.token !== previous?.token) {
        tx.abort();
        return;
      }
      if (frame) frames.add(frame, [projectId, next.frames[next.cursor].id]);
      if (current) {
        const keep = retained(next);
        for (const id of retained(current))
          if (!keep.has(id)) frames.delete([projectId, id]);
      }
      timelines.put(next, projectId);
    };
  });
}

export function deleteGraph(id: string) {
  localStorage.removeItem("storytracks-board-" + id);
  return persist(id);
}

export function appendFrame(
  p: Project,
  label: string,
  previous?: Timeline,
  baseline = false,
): Timeline {
  const id = uid();
  const base =
    baseline || !previous ? id : previous.frames[previous.cursor].base;
  // Preserve the current source for rollback even after many whiteboard edits.
  const source = baseline || !previous ? id : previous.base;
  const parent = baseline
    ? previous?.base
    : previous?.frames[previous.cursor].id;
  const frames: Frame[] = [
    ...(previous?.frames ?? []),
    { id, base, label, time: Date.now(), parent },
  ];
  if (frames.length > graphSnapshotLimit) {
    const index = frames.findIndex((f) => f.id !== source && f.id !== parent);
    const [removed] = frames.splice(index, 1);
    for (let i = 0; i < frames.length; i++) {
      if (frames[i].parent === removed.id)
        frames[i] = { ...frames[i], parent: removed.parent };
    }
  }
  return {
    token: uid(),
    revision: baseline || !previous ? p.revision : previous.revision,
    updatedAt: baseline || !previous ? p.updatedAt : previous.updatedAt,
    base: source,
    frames,
    cursor: frames.length - 1,
  };
}

// Keep alternative edits in the snapshot picker. Undo follows the card
// state the writer actually edited, even after jumping back in time.
export function adjacent(t: Timeline, redo = false) {
  const current = t.frames[t.cursor];
  if (!redo) return t.frames.findIndex((f) => f.id === current.parent);
  for (let i = t.frames.length - 1; i > t.cursor; i--)
    if (t.frames[i].parent === current.id) return i;
  return -1;
}

export async function loadFrame(
  projectId: string,
  timeline: Timeline,
): Promise<Draft> {
  const frame = timeline.frames[timeline.cursor];
  const db = await database();
  const base = await read<Project>(db, "frames", [projectId, frame.base]);
  const layers =
    frame.id === frame.base
      ? base
      : await read<Layers>(db, "frames", [projectId, frame.id]);
  if (!base || !layers)
    throw new Error("Snapshot unavailable. Reopen Graph view.");
  return { timeline, project: validateProject({ ...base, ...layers }) };
}

// Carry a draft through a trip to the writing canvas only when the live
// changes are confined to text on nodes untouched by the graph editor.
export function resumeWriting(
  base: Project,
  live: Project,
  draft: Project,
): Project | undefined {
  const same = (a: unknown, b: unknown) =>
    JSON.stringify(a) === JSON.stringify(b);
  const { nodes: before, ...beforeRest } = graphLayers(base);
  const { nodes: after, ...afterRest } = graphLayers(live);
  if (before.length !== after.length || !same(beforeRest, afterRest)) return;
  const nodes = [...draft.nodes];
  const index = new Map(nodes.map((n, i) => [n.id, i]));
  let changed = false;
  for (const [i, n] of after.entries()) {
    const old = before[i];
    if (same(old, n)) continue;
    const j = index.get(n.id);
    if (
      j === undefined ||
      !same({ ...old, title: n.title, blocks: n.blocks }, n) ||
      !same(nodes[j].blocks, old.blocks) ||
      nodes[j].title !== old.title ||
      nodes[j].templateId !== old.templateId
    )
      return;
    nodes[j] = { ...nodes[j], title: n.title, blocks: n.blocks };
    changed = true;
  }
  if (!changed) return;
  const result = { ...live, ...graphLayers(draft), nodes };
  if (same(graphLayers(result), graphLayers(live))) return;
  try {
    return validateProject(result);
  } catch {
    return;
  }
}
export async function readTimeline(projectId: string) {
  return read<Timeline | undefined>(await database(), "timelines", projectId);
}

export async function startGraph(p: Project): Promise<Draft> {
  const previous = await readTimeline(p.id);
  if (previous?.revision === p.revision && previous.updatedAt === p.updatedAt)
    return loadFrame(p.id, previous);
  // An edit on the writing canvas creates a new revision. Keep the local
  // arrangement without copying old text or structure over those edits.
  let carry: Project | undefined;
  if (previous) {
    const base = await read<Project>(await database(), "frames", [
      p.id,
      previous.base,
    ]);
    if (
      base &&
      base.graphPreset === p.graphPreset &&
      JSON.stringify(base.graphLayout) === JSON.stringify(p.graphLayout)
    ) {
      const last = (await loadFrame(p.id, previous)).project;
      const { graphPreset, graphLayout } = last;
      if (previous.frames[previous.cursor].base === previous.base)
        carry = resumeWriting(base, p, last);
      if (
        graphPreset !== p.graphPreset ||
        JSON.stringify(graphLayout) !== JSON.stringify(p.graphLayout)
      ) {
        carry ??= { ...p, graphPreset, graphLayout };
      }
    }
  }
  const timeline = appendFrame(
    p,
    "Saved story · revision " + p.revision,
    previous,
    true,
  );
  await persist(p.id, previous, timeline, p);
  if (carry)
    return recordGraph({ timeline, project: p }, carry, "Resume board");
  return { timeline, project: p };
}

export async function recordGraph(
  draft: Draft,
  project: Project,
  label: string,
): Promise<Draft> {
  const timeline = appendFrame(project, label, draft.timeline);
  await persist(project.id, draft.timeline, timeline, graphLayers(project));
  return { timeline, project };
}

export async function restoreGraph(draft: Draft, cursor: number) {
  const timeline = { ...draft.timeline, cursor, token: uid() };
  const restored = await loadFrame(draft.project.id, timeline);
  await persist(draft.project.id, draft.timeline, timeline);
  return restored;
}
