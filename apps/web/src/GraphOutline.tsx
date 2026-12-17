import { useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  ChevronLeft,
  ChevronsLeft,
  ChevronsRight,
  Settings2,
  Plus,
  Trash2,
  Eye,
} from "lucide-react";
import {
  ancestors,
  clone,
  getItem,
  nodeTitle,
  setState,
  removeTrashed,
  type Project,
  type StoryNode,
} from "./domain";
import { addCard, changeCard, type Card } from "./graph";
import {
  moveNodeBefore,
  organize,
  selectRange,
  type OrganizeKind,
} from "./organize";
import OutlineOrganizer from "./OutlineOrganizer";
import FindReplace from "./FindReplace";
import { GraphDialog } from "./GraphWriter";
import PlanningWorkspace, {
  PlanningNavigation,
  planningTitles,
} from "./PlanningWorkspace";
import type { PlanningMode } from "./planning";

type Props = {
  project: Project;
  cards: Card[];
  selected?: string;
  busy: boolean;
  error: string;
  update: (
    label: string,
    mutate: (p: Project) => string | void,
  ) => Promise<boolean>;
  select: (id: string) => void;
  inspect: (id: string) => void;
  openNode: (id: string) => void;
};
type Tool = Exclude<PlanningMode, "outline"> | "find" | "trash";
const kinds = { part: "sections", chapter: "chapters", node: "nodes" } as const;
export default function GraphOutline({
  project,
  cards,
  selected,
  busy,
  error,
  update,
  select,
  inspect,
  openNode,
}: Props) {
  const [tool, setTool] = useState<Tool>();
  const [query, setQuery] = useState("");
  const [showSuspended, setShowSuspended] = useState(false);
  const [folds, setFolds] = useState(
    () =>
      new Set(
        project.nodes.length > 200 ? project.chapters.map((c) => c.id) : [],
      ),
  );
  const [organizing, setOrganizing] = useState(false);
  const [kind, setKind] = useState<OrganizeKind>("nodes");
  const [ids, setIds] = useState<string[]>([]);
  const anchor = useRef("");
  const search = query.trim().toLowerCase();
  const hidden = new Set<string>();
  const visible = cards.filter((c) => {
    if (hidden.has(c.parent)) {
      hidden.add(c.id);
      return false;
    }
    if (!search && folds.has(c.id)) hidden.add(c.id);
    return (
      c.level !== "node" ||
      ((showSuspended || !c.suspended) &&
        (!search || (c.title + " " + c.body).toLowerCase().includes(search)))
    );
  });
  const byId = new Map(cards.map((c) => [c.id, c]));
  const current = byId.get(selected ?? "");
  const selection = ids.filter((id) => byId.has(id));
  function fold(level: "part" | "chapter") {
    const group = cards.filter((c) => c.level === level);
    const expand = group.length > 0 && group.every((c) => folds.has(c.id));
    const label = (expand ? "Expand" : "Collapse") + " all " + level + "s";
    const Icon =
      level === "part"
        ? expand
          ? ChevronRight
          : ChevronLeft
        : expand
          ? ChevronsRight
          : ChevronsLeft;
    return (
      <button
        className="icon-button"
        aria-label={label}
        title={label}
        disabled={!group.length}
        onClick={() => {
          const next = new Set(folds);
          for (const c of group) expand ? next.delete(c.id) : next.add(c.id);
          setFolds(next);
          setQuery("");
        }}
      >
        <Icon size={17} />
      </button>
    );
  }
  function toggle(id: string) {
    const next = new Set(folds);
    if (!next.delete(id)) next.add(id);
    setFolds(next);
    setQuery("");
  }
  function check(id: string, shift: boolean) {
    const ordered = visible
      .filter((c) => kinds[c.level] === kind)
      .map((c) => c.id);
    const next = selectRange(
      selection,
      ordered,
      selection.includes(anchor.current)
        ? anchor.current
        : (selection.at(-1) ?? ""),
      id,
      shift,
    );
    if (next.includes(id)) anchor.current = id;
    setIds(next);
  }
  const trash = [
    ...project.sections,
    ...project.chapters,
    ...project.nodes,
  ].filter((i) => i.trashed);
  return (
    <div className="graph-outline">
      <div className="graph-outline-heading">
        <strong>Story outline</strong>
        {fold("part")}
        {fold("chapter")}
        <button
          className="icon-button"
          title="Open trash"
          aria-label="Open trash"
          onClick={() => setTool("trash")}
        >
          <Trash2 size={15} />
        </button>
      </div>
      <div className="graph-totals">
        {(["part", "chapter", "node"] as const).map((level) => {
          const count = cards.filter(
            (c) => c.level === level && !c.suspended,
          ).length;
          return (
            <span key={level}>
              {count} {level}
              {count !== 1 ? "s" : ""}
            </span>
          );
        })}
      </div>
      <input
        aria-label="Search story"
        type="search"
        placeholder="Find in your story"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <fieldset disabled={busy}>
        <button className="button" onClick={() => setTool("find")}>
          Find
        </button>
        <button
          className="button"
          aria-pressed={organizing}
          onClick={() => {
            setOrganizing(!organizing);
            setIds([]);
          }}
        >
          {organizing ? "Done organizing" : "Organize"}
        </button>
        <button
          className="button"
          onClick={() => update("Add part", (p) => addCard(p, "part", ""))}
        >
          + Part
        </button>
      </fieldset>
      {organizing ? (
        <OutlineOrganizer
          project={project}
          kind={kind}
          count={selection.length}
          clear={() => setIds([])}
          setKind={(k) => {
            setKind(k);
            setIds([]);
          }}
          apply={async (action, target) => {
            const ok = await update(
              "Organize · " + action,
              (p) => organize(p, kind, selection, action, target)[0],
            );
            if (ok && ["copy", "move"].includes(action)) setIds([]);
          }}
        />
      ) : (
        current && (
          <fieldset disabled={busy || current.locked}>
            <button
              className="button"
              onClick={() =>
                update("Move up · " + current.title, (p) =>
                  changeCard(p, current.id, "up"),
                )
              }
            >
              Move up
            </button>
            <button
              className="button"
              onClick={() =>
                update("Move down · " + current.title, (p) =>
                  changeCard(p, current.id, "down"),
                )
              }
            >
              Move down
            </button>
          </fieldset>
        )
      )}
      <div className="graph-outline-tree">
        {visible.map((c) => (
          <div
            key={c.id}
            data-level={c.level}
            draggable={!busy && c.level === "node" && !c.locked}
            onDragStart={(e) =>
              e.dataTransfer.setData("text/storytracks-node", c.id)
            }
            onDragOver={(e) => {
              if (c.level === "node") e.preventDefault();
            }}
            onDrop={(e) => {
              e.preventDefault();
              const id = e.dataTransfer.getData("text/storytracks-node");
              if (
                !busy &&
                c.level === "node" &&
                id &&
                id !== c.id &&
                byId.has(id)
              )
                void update("Move node", (p) => {
                  moveNodeBefore(p, id, c.id);
                  return id;
                });
            }}
            className={c.id === selected ? "current" : ""}
          >
            {organizing && kinds[c.level] === kind && (
              <input
                type="checkbox"
                className="outline-check"
                aria-label={"Select " + c.level + " " + c.title}
                checked={selection.includes(c.id)}
                onChange={() => {}}
                onClick={(e) => check(c.id, e.shiftKey)}
              />
            )}
            {c.level !== "node" && (
              <button
                className="icon-button"
                aria-label={"Toggle " + c.level + " " + c.title}
                onClick={() => toggle(c.id)}
              >
                {folds.has(c.id) && !search ? (
                  <ChevronRight size={13} />
                ) : (
                  <ChevronDown size={13} />
                )}
              </button>
            )}
            <button
              className="graph-outline-label"
              title={c.title}
              aria-pressed={c.id === selected}
              onClick={() => select(c.id)}
            >
              {String(c.number).padStart(2, "0")} {c.title}
              {c.locked ? " · Locked" : ""}
              {c.suspended ? " · Paused" : ""}
            </button>
            <button
              className="icon-button"
              title="Card settings"
              aria-label={"Settings for " + c.level + " " + c.title}
              onClick={() => inspect(c.id)}
            >
              <Settings2 size={14} />
            </button>
            {c.level === "node" ? (
              <button
                className="icon-button"
                title="Go to node"
                aria-label={"Go to node " + c.title}
                onClick={() => openNode(c.id)}
              >
                <Eye size={14} />
              </button>
            ) : (
              <button
                className="icon-button"
                disabled={busy || c.locked}
                aria-label={
                  "Add " +
                  (c.level === "part" ? "chapter" : "node") +
                  " to " +
                  c.title
                }
                onClick={() => {
                  if (folds.has(c.id)) toggle(c.id);
                  void update("Add to " + c.title, (p) =>
                    addCard(p, c.level === "part" ? "chapter" : "node", c.id),
                  );
                }}
              >
                <Plus size={14} />
              </button>
            )}
          </div>
        ))}
      </div>
      <label className="check-label small-label">
        <input
          type="checkbox"
          checked={showSuspended}
          onChange={(e) => setShowSuspended(e.target.checked)}
        />{" "}
        Show suspended material
      </label>
      <div className="graph-planning-links">
        {(["guide", "world", "questions"] as const).map((key) => (
          <button
            className="text-button"
            key={key}
            onClick={() => setTool(key)}
          >
            {planningTitles[key]}
          </button>
        ))}
      </div>
      {tool === "find" && (
        <GraphDialog
          title="Find / Replace"
          close={() => setTool(undefined)}
          error={error}
        >
          <FindReplace
            project={project}
            query={query}
            setQuery={setQuery}
            within=""
            replaceInitially={false}
            change={(fn) => {
              void update("Find / Replace", fn);
            }}
            reveal={(id) => {
              select(id);
              setTool(undefined);
            }}
          />
        </GraphDialog>
      )}
      {tool === "trash" && (
        <GraphDialog
          title="Draft trash"
          close={() => setTool(undefined)}
          error={error}
        >
          <div className="trash-list">
            {!trash.length && <p>Your trash is empty.</p>}
            {trash.map((item) => (
              <div key={item.id}>
                <span>
                  {"chapterId" in item
                    ? nodeTitle(project, item as StoryNode)
                    : item.title}
                </span>
                <button
                  className="text-button"
                  disabled={busy}
                  onClick={() =>
                    update("Restore", (p) => {
                      if (
                        ancestors(p, getItem(p, item.id)!).some(
                          (a) => a.trashed,
                        )
                      )
                        throw new Error("Restore the parent first.");
                      setState(p, item.id, "trashed", false);
                      return item.id;
                    })
                  }
                >
                  Restore
                </button>
                <button
                  className="icon-button"
                  aria-label="Permanently delete"
                  disabled={busy}
                  onClick={() => {
                    if (
                      confirm(
                        "Remove this item and its contents from the draft?",
                      )
                    )
                      void update("Delete from draft", (p) =>
                        removeTrashed(p, item.id),
                      );
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        </GraphDialog>
      )}
      {tool && tool !== "trash" && tool !== "find" && (
        <GraphPlanning
          mode={tool}
          project={project}
          busy={busy}
          error={error}
          update={update}
          close={() => setTool(undefined)}
          chapterId={
            current?.level === "chapter"
              ? current.id
              : current?.level === "node"
                ? current.parent
                : (cards.find((c) => c.parent === current?.id)?.id ?? "")
          }
        />
      )}
    </div>
  );
}

function GraphPlanning({
  project,
  mode,
  chapterId,
  update,
  busy,
  error,
  close,
}: Pick<Props, "project" | "update" | "busy" | "error"> & {
  mode: Exclude<PlanningMode, "outline">;
  chapterId: string;
  close: () => void;
}) {
  const [working, setWorking] = useState(project);
  const [selection, select] = useState("");
  const [message, setMessage] = useState("");
  const browse = useRef<HTMLDivElement>(null);
  function leave() {
    if (
      !busy &&
      (working === project || confirm("Discard unsaved planning changes?"))
    )
      close();
  }
  async function save() {
    if (
      working === project ||
      (await update(planningTitles[mode], (p) => {
        p.nodes = working.nodes;
        p.workbook = working.workbook;
      }))
    )
      close();
  }
  const props = { project: working, mode, selection, select };
  return (
    <GraphDialog
      title={planningTitles[mode]}
      close={leave}
      error={message || error}
    >
      <div className="graph-planning">
        <div ref={browse}>
          <PlanningNavigation {...props} />
        </div>
        <PlanningWorkspace
          {...props}
          chapterId={chapterId}
          openNavigation={() =>
            browse.current?.querySelector("button")?.focus()
          }
          openOutline={save}
          change={(fn) => {
            try {
              const next = {
                ...working,
                nodes: clone(working.nodes),
                workbook: clone(working.workbook),
              };
              fn(next);
              setWorking(next);
              setMessage("");
            } catch (e) {
              setMessage(String(e));
            }
          }}
        />
      </div>
      <div className="modal-footer">
        <button className="primary small" disabled={busy} onClick={save}>
          Save to draft
        </button>
      </div>
    </GraphDialog>
  );
}
