import JSZip from "jszip";
import { Project } from "./domain";
import {
  assetPath,
  heading,
  publication,
  safeName,
  verifyAssets,
  writeMarkdown,
} from "./export";
import { loadFrame, readTimeline } from "./graphHistory";

export type VersionOptions = {
  revisions: boolean;
  branches: boolean;
  history: boolean;
};

export const defaultVersions: VersionOptions = {
  revisions: false,
  branches: false,
  history: false,
};

export const hasVersions = (options: VersionOptions) =>
  options.revisions || options.branches || options.history;

// Walk both directions so publishing from a branch also finds its siblings.
// A deleted parent can still connect branches. Never revisit a cyclic link.
function storyFamily(current: Project, projects: Project[]) {
  const links = new Map<string, string[]>();
  function connect(a: string, b: string) {
    const list = links.get(a) ?? [];
    list.push(b);
    links.set(a, list);
  }
  for (const p of projects) {
    if (!p.branchOf) continue;
    connect(p.id, p.branchOf);
    connect(p.branchOf, p.id);
  }
  const ids = new Set([current.id]);
  for (const id of ids)
    for (const neighbour of links.get(id) ?? []) ids.add(neighbour);
  return [
    current,
    ...projects
      .filter((p) => p.id !== current.id && ids.has(p.id))
      .sort(
        (a, b) =>
          a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
      ),
  ];
}

const number = (value: number) => String(value).padStart(2, "0");

export async function versionPublication(
  current: Project,
  projects: Project[],
  includeSuspended: boolean,
  options: VersionOptions,
) {
  const saved = projects.find((p) => p.id === current.id);
  if (!saved || saved.revision !== current.revision)
    throw new Error(
      "The story changed in another window. Reopen it before publishing.",
    );

  const family =
    options.branches || options.history
      ? storyFamily(saved, projects)
      : [saved];
  const zip = new JSZip();
  const versions = family.map((project, i) => ({
    project,
    key: i ? "story-" + number(i) : "main",
    folder: i ? "branches/story-" + number(i) : "main",
    include: i === 0 || options.branches,
  }));
  const names = new Map(versions.map((v) => [v.project.id, v.key]));
  const history = [
    "# Version history",
    "",
    "The selected story is labeled main. Dates are in UTC.",
    "",
    "## Stories",
    "",
  ];
  const events: { time: number; text: string }[] = [];

  // Revisions often share all their media. Keep one verified copy per hash
  // and generate relative links directly, leaving the author's prose alone.
  async function addStory(p: Project, folder: string) {
    const prefix = "../".repeat(folder.split("/").length);
    const sharedPath = (a: Project["assets"][number]) =>
      assetPath(a).replace(a.id, a.hash);
    const out = publication(p, includeSuspended, (a) => prefix + sharedPath(a));
    writeMarkdown(zip.folder(folder)!, out);
    const assets = out.assets.filter((a) => !zip.file(sharedPath(a)));
    await verifyAssets({ ...p, assets });
    for (const asset of assets)
      zip.file(sharedPath(asset), asset.data, { base64: true });
  }

  for (const { project, key, folder, include } of versions) {
    if (include) await addStory(project, folder);
    const snapshots = options.revisions && include;
    if (!options.history && !snapshots) continue;
    const timeline = await readTimeline(project.id);
    const frames = timeline?.frames ?? [];
    if (options.history) {
      const parent = project.branchOf
        ? "branch of " + (names.get(project.branchOf) ?? "an unavailable story")
        : "original story";
      history.push(
        `- **${key}** — ${heading(project.name)} (${parent}, ${frames.length} local snapshots)`,
      );
      events.push(
        { time: Date.parse(project.createdAt), text: key + " — Created" },
        {
          time: Date.parse(project.updatedAt),
          text: key + " — Saved revision " + project.revision,
        },
      );
    }
    if (snapshots && !frames.length)
      zip.file(
        "revisions/" + key + "/README.txt",
        "No graph snapshots are available on this device.",
      );
    if (!timeline) continue;
    for (const [index, frame] of frames.entries()) {
      const n = number(index + 1);
      if (options.history) {
        const parent = frames.findIndex((f) => f.id === frame.parent);
        // Action labels may contain titles of suspended or deleted cards.
        const action = frame.label.match(/^Saved story · revision \d+$/)
          ? frame.label
          : frame.label.split(" · ")[0];
        events.push({
          time: frame.time,
          text:
            `${key} — Snapshot ${n} — ${heading(action)}` +
            (parent < 0 ? "" : " (from snapshot " + number(parent + 1) + ")"),
        });
      }
      if (snapshots) {
        const draft = await loadFrame(project.id, {
          ...timeline,
          cursor: index,
        });
        await addStory(draft.project, "revisions/" + key + "/" + n);
      }
    }
  }
  if (options.branches && family.length === 1)
    zip.file(
      "branches/README.txt",
      "No other stories are linked to this story.",
    );
  if (options.history) {
    history.push("", "## Timeline", "");
    for (const event of events.sort((a, b) => a.time - b.time)) {
      const date = Number.isFinite(event.time)
        ? new Date(event.time).toISOString().replace("T", " ").slice(0, 19)
        : "Unknown date";
      history.push(`- ${date} · ${event.text}`);
    }
    zip.file("version-history.md", history.join("\n") + "\n");
  }
  return {
    filename: safeName(saved.name) + "-versions.zip",
    blob: await zip.generateAsync({ type: "blob", compression: "DEFLATE" }),
  };
}
