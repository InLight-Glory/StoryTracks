import { useEffect, useMemo, useRef, useState } from "react";
import {
  clone,
  active,
  setState,
  textBlock,
  assertEditable,
  detach,
  getItem,
  validateProject,
  type Project,
} from "./domain";
import {
  addCard,
  arrange,
  presets,
  presetFor,
  changeCard,
  connections,
  editCard,
  layout,
  type Level,
} from "./graph";
import {
  startGraph,
  recordGraph,
  restoreGraph,
  graphLayers,
  graphSnapshotLimit,
  adjacent,
  type Draft,
} from "./graphHistory";
import GraphBoard from "./GraphBoard";
import GraphOutline from "./GraphOutline";
import { GraphWriter } from "./GraphWriter";
import { PanelRightClose, PanelRightOpen } from "lucide-react";
import "./graph.css";

export type Outcome = "replace" | "branch" | "main";
type Props = {
  source: Project;
  initial: string;
  goToNode: (id: string) => void;
  close: () => void;
  finish: (project: Project, mode: Outcome, name: string) => Promise<void>;
};

export default function GraphView({
  source,
  initial,
  close,
  finish,
  goToNode,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const boot = useRef(false);
  const [draft, setDraft] = useState<Draft>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [id, setId] = useState(initial);
  const [focus, setFocus] = useState(0);
  const [minimum, setMinimum] = useState(2);
  const [mode, setMode] = useState<Outcome>();
  const [name, setName] = useState("");
  const [editing, setEditing] = useState(false);
  const [outline, setOutline] = useState(false);
  const [panel, setPanel] = useState(true);
  const [writing, setWriting] = useState("");
  const [dirty, setDirty] = useState(false);
  const project = draft?.project;
  const cards = useMemo(() => (project ? layout(project) : []), [project]);
  const card = cards.find((c) => c.id === id) ?? cards[0];
  const links = useMemo(
    () =>
      card?.level === "node" && minimum
        ? connections(cards, card.id, minimum)
        : [],
    [card, cards, minimum],
  );
  const parent = cards.find((c) => c.id === card?.parent);
  const part =
    card?.level === "part"
      ? card
      : card?.level === "chapter"
        ? parent
        : cards.find((c) => c.id === parent?.parent);
  const chapter =
    card?.level === "chapter"
      ? card
      : card?.level === "node"
        ? parent
        : undefined;
  const item = project && card ? getItem(project, card.id) : undefined;
  const node = project?.nodes.find((n) => n.id === card?.id);
  const template = node?.templateId;
  const block = node?.blocks.find((b) => b.type === "text");
  const timeline = draft?.timeline;
  const selected = timeline?.frames[timeline.cursor];
  const undo = timeline ? adjacent(timeline) : -1;
  const redo = timeline ? adjacent(timeline, true) : -1;
  const older = selected?.base !== timeline?.base;
  const siblings = cards.filter((c) => c.parent === card?.parent);
  const index = siblings.indexOf(card);
  async function perform(action: () => Promise<void>) {
    if (busy) return false;
    setError("");
    setBusy(true);
    try {
      await action();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    if (!boot.current) {
      boot.current = true;
      void perform(async () => setDraft(await startGraph(source)));
    }
    return () => el.close();
  }, []);
  function leave() {
    if (busy) return;
    if (mode) {
      setMode(undefined);
      return;
    }
    if (editing) {
      if (!dirty || window.confirm("Discard your unsaved card edits?")) {
        setEditing(false);
        setDirty(false);
      }
      return;
    }
    close();
  }
  function go(target: string) {
    if (target) setId(target);
    setFocus((v) => (target ? 1 : -1) * (Math.abs(v) + 1));
  }
  async function update(label: string, mutate: (p: Project) => string | void) {
    if (!draft) return false;
    return perform(async () => {
      const p = { ...draft.project, ...clone(graphLayers(draft.project)) };
      const target = mutate(p);
      if (
        presetFor(p) === "free" &&
        (p.nodes.length !== draft.project.nodes.length ||
          p.chapters.length !== draft.project.chapters.length ||
          p.sections.length !== draft.project.sections.length)
      ) {
        arrange(p, layout(p), "free");
      }
      validateProject(p);
      setDraft(await recordGraph(draft, p, label));
      setWriting("");
      setEditing(false);
      setDirty(false);
      if (typeof target === "string") go(target);
    });
  }
  function travel(cursor: number) {
    if (
      !draft ||
      cursor < 0 ||
      cursor >= draft.timeline.frames.length ||
      editing ||
      mode
    )
      return;
    void perform(async () => {
      setDraft(await restoreGraph(draft, cursor));
      go("");
    });
  }
  function create(level: Level) {
    const owner = level === "node" ? chapter : part;
    update("Add " + level, (p) => addCard(p, level, owner?.id ?? ""));
  }
  function action(kind: Parameters<typeof changeCard>[2], target?: string) {
    update(
      {
        copy: "Copy",
        remove: "Trash",
        up: "Move up",
        down: "Move down",
        move: "Move",
      }[kind] +
        " · " +
        card.title,
      (p) => changeCard(p, card.id, kind, target),
    );
  }
  function choose(outcome: Outcome) {
    setName(
      outcome === "branch"
        ? source.name.slice(0, 191) + " (branch)"
        : outcome === "main"
          ? ""
          : source.name,
    );
    setMode(outcome);
    setError("");
  }
  function openNode(target: string) {
    const original = source.nodes.find((n) => n.id === target);
    const current = project?.nodes.find((n) => n.id === target);
    if (!current) return;
    if (
      original &&
      active(source, original, true) &&
      original.title === current.title &&
      original.templateId === current.templateId &&
      JSON.stringify(original.blocks) === JSON.stringify(current.blocks)
    ) {
      goToNode(target);
    } else {
      setId(target);
      setWriting(target);
    }
  }
  const inactive = busy || !!mode || editing || !!writing;
  return (
    <dialog
      ref={dialog}
      className="graph-dialog"
      aria-label="Graph view"
      onCancel={(e) => {
        e.preventDefault();
        leave();
      }}
      onKeyDown={(e) => {
        if (
          (e.ctrlKey || e.metaKey) &&
          e.key.toLowerCase() === "z" &&
          !editing &&
          !writing &&
          e.target instanceof HTMLElement &&
          !e.target.closest("input,textarea,dialog dialog") &&
          timeline &&
          !mode
        ) {
          e.preventDefault();
          travel(e.shiftKey ? redo : undo);
        }
      }}
    >
      <header>
        <div>
          <span className="eyebrow">
            GRAPH VIEW · {source.branchOf ? "BRANCH" : "DRAFT"}
          </span>
          <h2>{source.name}</h2>
        </div>
        {timeline && (
          <fieldset disabled={inactive}>
            <button
              className="button"
              disabled={undo < 0}
              onClick={() => travel(undo)}
            >
              Undo
            </button>
            <button
              className="button"
              disabled={redo < 0}
              onClick={() => travel(redo)}
            >
              Redo
            </button>
            <select
              aria-label="Graph snapshots"
              value={timeline.cursor}
              onChange={(e) => travel(+e.target.value)}
            >
              {timeline.frames
                .map((f, i) => (
                  <option key={f.id} value={i}>
                    {i + 1}. {f.label} · {new Date(f.time).toLocaleString()}
                  </option>
                ))
                .reverse()}
            </select>
            <button className="button" onClick={() => choose("replace")}>
              Replace story
            </button>
            <button className="primary small" onClick={() => choose("branch")}>
              Branch
            </button>
            {source.branchOf && (
              <button className="button" onClick={() => choose("main")}>
                Save as main story
              </button>
            )}
          </fieldset>
        )}
        <button className="button" onClick={leave} disabled={busy}>
          {mode || editing ? "Cancel" : "Close"}
        </button>
      </header>
      {error && <div role="alert">{error}</div>}
      {draft && timeline && project && (
        <>
          {mode ? (
            <form
              className="graph-confirm"
              onSubmit={(e) => {
                e.preventDefault();
                void perform(() => finish(project, mode, name.trim()));
              }}
            >
              <span className="eyebrow">GRAPH VIEW</span>
              <h2>
                {mode === "replace"
                  ? "Replace “" + source.name + "”?"
                  : mode === "branch"
                    ? "Create a working branch"
                    : "Save as main story"}
              </h2>
              {mode === "replace" ? (
                <p>
                  This snapshot will replace the full saved story. You can roll
                  back from Graph snapshots on this device.
                  {older &&
                    " This version also restores older text, attachments and settings."}
                </p>
              ) : (
                <>
                  <p>
                    {mode === "branch"
                      ? "Continue in a separate project. Your current story stays intact."
                      : "Open an independent main project. The branch and original story stay intact."}
                  </p>
                  <label className="field">
                    <span>New story name</span>
                    <input
                      required
                      maxLength={200}
                      autoFocus
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                    />
                  </label>
                </>
              )}
              <div className="modal-footer">
                <button
                  type="button"
                  className="button"
                  disabled={busy}
                  onClick={leave}
                >
                  Back to graph
                </button>
                <button
                  className="primary"
                  disabled={
                    busy ||
                    !name.trim() ||
                    (mode !== "replace" && name.trim() === source.name)
                  }
                >
                  {mode === "replace"
                    ? "Confirm replacement"
                    : mode === "branch"
                      ? "Create branch"
                      : "Save as main story"}
                </button>
              </div>
            </form>
          ) : (
            <div className={panel ? "graph-work" : "graph-work panel-hidden"}>
              {writing && node && (
                <GraphWriter
                  project={project}
                  node={node}
                  busy={busy}
                  error={error}
                  close={() => setWriting("")}
                  save={(title, texts) =>
                    update("Write · " + card.title, (p) => {
                      const n = p.nodes.find((n) => n.id === writing)!;
                      assertEditable(p, n);
                      if (n.templateId)
                        throw new Error("Detach the template to edit it.");
                      n.title = title;
                      const blocks = n.blocks.filter((b) => b.type === "text");
                      texts.forEach((text, i) => {
                        if (blocks[i]) blocks[i].text = text;
                        else n.blocks.push(textBlock(text));
                      });
                    })
                  }
                />
              )}
              <GraphBoard
                cards={cards}
                selected={card?.id ?? ""}
                links={links}
                focus={focus}
                disabled={inactive}
                select={(target) => {
                  if (!inactive) setId(target);
                }}
                openNode={openNode}
                panelButton={
                  <button
                    aria-label={
                      panel ? "Collapse right panel" : "Open right panel"
                    }
                    title={panel ? "Collapse right panel" : "Open right panel"}
                    disabled={inactive}
                    onClick={() => setPanel(!panel)}
                  >
                    {panel ? (
                      <PanelRightClose size={16} />
                    ) : (
                      <PanelRightOpen size={16} />
                    )}
                  </button>
                }
                projectId={source.id}
                preset={presetFor(project)}
                arrange={(preset, drag) =>
                  update(
                    drag
                      ? "Arrange · " +
                          cards.find((c) => c.id === drag.id)?.title
                      : presets[preset],
                    (p) => {
                      arrange(p, cards, preset, drag);
                      if (preset !== "free") return "";
                    },
                  )
                }
              />
              <aside hidden={!panel}>
                <div className="graph-summary">
                  <span className="eyebrow">
                    {busy
                      ? "SAVING…"
                      : `LOCAL SNAPSHOTS · ${timeline.frames.length} / ${graphSnapshotLimit}`}
                  </span>
                  <p>
                    {older
                      ? "Earlier revision selected. Review before replacing."
                      : timeline.base === selected?.id
                        ? "Viewing the saved story."
                        : "Draft saved on this device."}
                  </p>
                </div>
                <div className="graph-panel-tabs">
                  <button
                    aria-pressed={!outline}
                    disabled={inactive}
                    onClick={() => setOutline(false)}
                  >
                    Card
                  </button>
                  <button
                    aria-pressed={outline}
                    disabled={inactive}
                    onClick={() => setOutline(true)}
                  >
                    Outline
                  </button>
                </div>
                {outline ? (
                  <GraphOutline
                    project={project}
                    cards={cards}
                    selected={card?.id}
                    busy={busy}
                    error={error}
                    update={update}
                    select={go}
                    inspect={(target) => {
                      go(target);
                      setOutline(false);
                    }}
                    openNode={openNode}
                  />
                ) : (
                  <>
                    <fieldset disabled={inactive}>
                      <button className="button" onClick={() => create("part")}>
                        + Part
                      </button>
                      <button
                        className="button"
                        disabled={!part || part.locked}
                        onClick={() => create("chapter")}
                      >
                        + Chapter
                      </button>
                      <button
                        className="button"
                        disabled={!chapter || chapter.locked}
                        onClick={() => create("node")}
                      >
                        + Node
                      </button>
                    </fieldset>
                    {card && item && (
                      <>
                        <label className="field">
                          <span>Selected card</span>
                          <select
                            disabled={inactive}
                            value={card.id}
                            onChange={(e) => go(e.target.value)}
                          >
                            {cards.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.level} {c.number} · {c.title}
                              </option>
                            ))}
                          </select>
                        </label>
                        {editing ? (
                          <form
                            onChange={() => setDirty(true)}
                            onSubmit={(e) => {
                              e.preventDefault();
                              const data = new FormData(e.currentTarget);
                              update("Edit · " + card.title, (p) =>
                                editCard(
                                  p,
                                  card.id,
                                  String(data.get("title")),
                                  data.get("body")?.toString(),
                                ),
                              );
                            }}
                          >
                            <label className="field">
                              <span>Card title</span>
                              <input
                                autoFocus
                                name="title"
                                defaultValue={item.title}
                                onFocus={(e) => e.target.select()}
                              />
                            </label>
                            {card.level === "node" && (
                              <label className="field">
                                <span>First text block</span>
                                <textarea
                                  rows={6}
                                  name="body"
                                  defaultValue={block?.text ?? ""}
                                />
                              </label>
                            )}
                            <button className="primary small" disabled={busy}>
                              Save card
                            </button>
                          </form>
                        ) : (
                          <>
                            <h3>{card.title}</h3>
                            {node && (
                              <fieldset disabled={busy}>
                                <button
                                  className="primary small"
                                  onClick={() => openNode(node.id)}
                                >
                                  Go to node
                                </button>
                                <button
                                  className="button"
                                  onClick={() => setWriting(node.id)}
                                >
                                  Write in graph
                                </button>
                              </fieldset>
                            )}
                            {card.body && (
                              <p className="graph-excerpt">{card.body}</p>
                            )}
                            <fieldset disabled={busy}>
                              {template ? (
                                <button
                                  className="button"
                                  disabled={card.locked}
                                  onClick={() =>
                                    update("Detach template", (p) =>
                                      detach(
                                        p,
                                        p.nodes.find((n) => n.id === card.id)!,
                                      ),
                                    )
                                  }
                                >
                                  Detach template
                                </button>
                              ) : (
                                <button
                                  className="button"
                                  disabled={card.locked}
                                  onClick={() => setEditing(true)}
                                >
                                  Rename / edit
                                </button>
                              )}
                              <button
                                className="button"
                                onClick={() => action("copy")}
                              >
                                Copy
                              </button>
                              <button
                                className="button graph-trash"
                                disabled={card.locked}
                                onClick={() => action("remove")}
                              >
                                Trash
                              </button>
                            </fieldset>
                            <fieldset disabled={busy}>
                              {(["locked", "suspended"] as const).map(
                                (field) => {
                                  const label =
                                    field === "locked"
                                      ? item.locked
                                        ? "Unlock"
                                        : "Lock"
                                      : item.suspended
                                        ? "Resume"
                                        : "Suspend";
                                  return (
                                    <button
                                      className="button"
                                      key={field}
                                      onClick={() =>
                                        update(
                                          label + " · " + card.title,
                                          (p) =>
                                            setState(
                                              p,
                                              item.id,
                                              field,
                                              !item[field],
                                            ),
                                        )
                                      }
                                    >
                                      {label}
                                    </button>
                                  );
                                },
                              )}
                            </fieldset>
                            <fieldset disabled={busy || card.locked}>
                              <button
                                className="button"
                                disabled={index <= 0}
                                onClick={() => action("up")}
                              >
                                ↑ Move up
                              </button>
                              <button
                                className="button"
                                disabled={index === siblings.length - 1}
                                onClick={() => action("down")}
                              >
                                ↓ Move down
                              </button>
                            </fieldset>
                            {parent && (
                              <label className="field">
                                <span>Move to {parent.level}</span>
                                <select
                                  disabled={busy || card.locked}
                                  value={parent.id}
                                  onChange={(e) =>
                                    action("move", e.target.value)
                                  }
                                >
                                  {cards
                                    .filter((c) => c.level === parent.level)
                                    .map((c) => (
                                      <option
                                        disabled={c.locked}
                                        value={c.id}
                                        key={c.id}
                                      >
                                        {c.number} · {c.title}
                                      </option>
                                    ))}
                                </select>
                              </label>
                            )}
                            {card.level === "node" && (
                              <div className="graph-related">
                                <label className="field">
                                  <span>Suggested links · shared words</span>
                                  <select
                                    value={minimum}
                                    onChange={(e) =>
                                      setMinimum(+e.target.value)
                                    }
                                  >
                                    {[0, 1, 2, 3, 5].map((n) => (
                                      <option key={n} value={n}>
                                        {n ? n + " or more" : "Off"}
                                      </option>
                                    ))}
                                  </select>
                                </label>
                                {!!minimum && !links.length && (
                                  <p>No matches at this setting.</p>
                                )}
                                {links.map(({ card: c, shared }) => (
                                  <button key={c.id} onClick={() => go(c.id)}>
                                    {c.title}
                                    <small>
                                      {shared.length} ·{" "}
                                      {shared.slice(0, 6).join(", ")}
                                    </small>
                                  </button>
                                ))}
                              </div>
                            )}
                          </>
                        )}
                      </>
                    )}
                  </>
                )}
              </aside>
            </div>
          )}
        </>
      )}
    </dialog>
  );
}
