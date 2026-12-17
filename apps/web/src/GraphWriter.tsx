import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  effective,
  resolvedBlocks,
  nodeTitle,
  type Project,
  type StoryNode,
} from "./domain";
import NodeTextField from "./NodeTextField";

export function GraphDialog({
  title,
  close,
  children,
  error,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  error?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className="modal wide graph-subdialog"
      onCancel={(e) => {
        e.preventDefault();
        e.stopPropagation();
        close();
      }}
    >
      <div className="modal-head">
        <h2>{title}</h2>
        <button className="button" aria-label="Close dialog" onClick={close}>
          Close
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {children}
    </dialog>
  );
}

export function GraphWriter({
  project,
  node,
  busy,
  save,
  close,
  error,
}: {
  project: Project;
  node: StoryNode;
  busy: boolean;
  close: () => void;
  save: (title: string, texts: string[]) => void;
  error: string;
}) {
  const [title, setTitle] = useState(node.title);
  const [dirty, setDirty] = useState(false);
  const blocks = resolvedBlocks(project, node);
  const [texts, setTexts] = useState(() => {
    const values = blocks.filter((b) => b.type === "text").map((b) => b.text);
    return values.length ? values : [""];
  });
  const locked = effective(project, node, "locked") || !!node.templateId;
  function leave() {
    if (!busy && (!dirty || confirm("Discard unsaved writing?"))) close();
  }
  return (
    <GraphDialog title="Write in graph" close={leave} error={error}>
      <p>
        {locked
          ? "This card is read-only. Check its locks or linked template."
          : "Save to the graph draft. Your saved story stays unchanged until you replace it."}
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!locked) save(title, texts);
        }}
      >
        <label className="field">
          <span>Node title</span>
          <input
            disabled={locked || busy}
            value={node.templateId ? nodeTitle(project, node) : title}
            onChange={(e) => {
              setTitle(e.target.value);
              setDirty(true);
            }}
          />
        </label>
        {texts.map((text, i) => (
          <label key={i} className="field">
            <span>Text block {i + 1}</span>
            <NodeTextField
              value={text}
              readOnly={locked || busy}
              autoFocus={!i}
              rows={8}
              onValueChange={(value) => {
                setDirty(true);
                setTexts((values) =>
                  values.map((v, index) => (i === index ? value : v)),
                );
              }}
            />
          </label>
        ))}
        {blocks.some((b) => b.type !== "text") && (
          <p>
            Media and handwriting are preserved in their original positions.
          </p>
        )}
        {!locked && (
          <div className="modal-footer">
            <button
              className="button"
              type="button"
              disabled={busy}
              onClick={() => {
                setTexts([...texts, ""]);
                setDirty(true);
              }}
            >
              Add text block
            </button>
            <button className="primary small" disabled={busy}>
              Save to draft
            </button>
          </div>
        )}
      </form>
    </GraphDialog>
  );
}
