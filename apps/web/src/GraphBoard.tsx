import { useMemo, useRef, useState, useLayoutEffect } from "react";
import {
  dividers,
  dragGroup,
  presets,
  type Preset,
  width,
  height,
  type Card,
  type Point,
  type connections,
} from "./graph";

type Props = {
  cards: Card[];
  selected: string;
  links: ReturnType<typeof connections>;
  select: (id: string) => void;
  projectId: string;
  panelButton: React.ReactNode;
  preset: Preset;
  arrange: (preset: Preset, drag?: { id: string; delta: Point }) => void;
  openNode: (id: string) => void;
  focus: number;
  disabled: boolean;
};

function connector(a: Card, b: Card) {
  const x = a.x + width / 2,
    y = a.y + height / 2,
    end = b.y + height / 2;
  if (b.level === "node" && Math.abs(a.x + 24 - b.x) < 2 && b.y > a.y + height)
    return `M${a.x + 7},${y} V${end - 12} q0,12 12,12 H${b.x}`;
  const mid = (y + end) / 2;
  return `M${x},${y} C${x},${mid} ${b.x + width / 2},${mid} ${b.x + width / 2},${end}`;
}

export default function GraphBoard({
  cards,
  selected,
  links,
  select,
  projectId,
  panelButton,
  preset,
  arrange,
  openNode,
  focus,
  disabled,
}: Props) {
  const board = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ x: 40, y: 40, k: 1 });
  const [moving, setMoving] = useState<{ id: string; delta: Point } | null>(
    null,
  );
  const guides = useMemo(() => dividers(cards, preset), [cards, preset]);
  const movingIds = useMemo(
    () => (moving ? dragGroup(cards, moving.id) : null),
    [cards, moving?.id],
  );
  const storageKey = "storytracks-board-" + projectId;
  const [query, setQuery] = useState("");
  const gesture = useRef<{
    pointer: number;
    origin: Point;
    card?: Card;
    pan: Point;
  } | null>(null);
  const byId = useMemo(() => new Map(cards.map((c) => [c.id, c])), [cards]);
  const visible = (card: Card) =>
    moving && movingIds?.has(card.id)
      ? { ...card, x: card.x + moving.delta.x, y: card.y + moving.delta.y }
      : card;
  const matches = useMemo(
    () =>
      query.trim()
        ? cards.filter((c) =>
            (c.title + " " + c.body)
              .toLowerCase()
              .includes(query.trim().toLowerCase()),
          )
        : [],
    [query, cards],
  );
  const matchIds = new Set(matches.map((c) => c.id));
  function fit(opening = false) {
    const el = board.current;
    if (!el || !cards.length) return;
    let x = Infinity,
      y = Infinity,
      right = -Infinity,
      bottom = -Infinity;
    for (const c of cards) {
      x = Math.min(x, c.x);
      y = Math.min(y, c.y);
      right = Math.max(right, c.x + width);
      bottom = Math.max(bottom, c.y + height);
    }
    const k = Math.min(
      1.15,
      (el.clientWidth - 56) / (right - x),
      (el.clientHeight - 56) / (bottom - y),
    );
    if (opening && k < 0.42 && selected) {
      locate(byId.get(selected));
      return;
    }
    setView({
      x: (el.clientWidth - (right + x) * k) / 2,
      y: (el.clientHeight - (bottom + y) * k) / 2,
      k: Math.max(0.001, k),
    });
  }
  function locate(card?: Card) {
    const el = board.current;
    if (!card || !el) return;
    const k = Math.max(0.85, view.k);
    setView({
      x: el.clientWidth / 2 - (card.x + width / 2) * k,
      y: el.clientHeight / 2 - (card.y + height / 2) * k,
      k,
    });
  }
  const first = useRef(true);
  useLayoutEffect(() => {
    if (first.current) {
      try {
        const saved = JSON.parse(localStorage.getItem(storageKey) ?? "null");
        if (
          saved &&
          [saved.x, saved.y, saved.k].every(Number.isFinite) &&
          saved.k > 0 &&
          saved.k <= 2
        ) {
          setView(saved);
          first.current = false;
          return;
        }
      } catch {}
    }
    if (first.current || focus < 0) {
      fit(first.current);
      first.current = false;
    } else locate(byId.get(selected));
  }, [focus]);
  useLayoutEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(view));
    } catch {}
  }, [view, storageKey]);
  useLayoutEffect(() => {
    const element = board.current!;
    let w = element.clientWidth,
      h = element.clientHeight;
    const resize = new ResizeObserver(() => {
      const dx = (element.clientWidth - w) / 2,
        dy = (element.clientHeight - h) / 2;
      w = element.clientWidth;
      h = element.clientHeight;
      if (dx || dy) setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
    });
    resize.observe(element);
    return () => resize.disconnect();
  }, []);
  function zoom(factor: number, at?: Point) {
    const el = board.current!;
    const x = at?.x ?? el.clientWidth / 2,
      y = at?.y ?? el.clientHeight / 2;
    setView((v) => {
      const k = Math.min(2, Math.max(Math.min(0.05, v.k), v.k * factor));
      return { k, x: x - ((x - v.x) * k) / v.k, y: y - ((y - v.y) * k) / v.k };
    });
  }
  function jump() {
    const item =
      matches[
        (matches.findIndex((c) => c.id === selected) + 1) % matches.length
      ];
    if (item) {
      select(item.id);
      locate(item);
    }
  }
  const chosen = byId.get(selected);
  return (
    <section className="graph-surface">
      <div className="graph-tools">
        <input
          type="search"
          aria-label="Search graph"
          placeholder="Find a card or phrase"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") jump();
          }}
        />
        {query && (
          <button disabled={!matches.length} onClick={jump}>
            {matches.length} found →
          </button>
        )}
        <button aria-label="Zoom out graph" onClick={() => zoom(0.8)}>
          −
        </button>
        <button title="Center selection" onClick={() => locate(chosen)}>
          {Math.round(view.k * 100)}%
        </button>
        <button aria-label="Zoom in graph" onClick={() => zoom(1.25)}>
          +
        </button>
        <button onClick={() => fit()}>Fit</button>
        <label className="graph-structure">
          Structure
          <select
            aria-label="Structure preset"
            disabled={disabled}
            value={preset}
            onChange={(e) => arrange(e.target.value as Preset)}
          >
            {Object.entries(presets).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {panelButton}
      </div>
      <div
        className="graph-viewport"
        ref={board}
        aria-label="Story whiteboard"
        style={{
          backgroundPosition: `${view.x}px ${view.y}px`,
          backgroundSize: `${Math.max(12, 24 * view.k)}px ${Math.max(12, 24 * view.k)}px`,
        }}
        onWheel={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          zoom(e.deltaY > 0 ? 0.88 : 1 / 0.88, {
            x: e.clientX - rect.left,
            y: e.clientY - rect.top,
          });
        }}
        onPointerDown={(e) => {
          if (e.button !== 0 || gesture.current) return;
          const id = (e.target as HTMLElement).closest<HTMLElement>(
            "[data-card]",
          )?.dataset.card;
          if (id && disabled) return;
          if (id) select(id);
          gesture.current = {
            pointer: e.pointerId,
            origin: { x: e.clientX, y: e.clientY },
            card: id ? byId.get(id) : undefined,
            pan: view,
          };
          (
            (e.target as HTMLElement).closest<HTMLElement>("[data-card]") ??
            e.currentTarget
          ).setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const g = gesture.current;
          if (!g || g.pointer !== e.pointerId) return;
          const dx = e.clientX - g.origin.x,
            dy = e.clientY - g.origin.y;
          if (g.card) {
            if (!moving && Math.hypot(dx, dy) < 4) return;
            setMoving({
              id: g.card.id,
              delta: { x: dx / view.k, y: dy / view.k },
            });
          } else setView({ ...view, x: g.pan.x + dx, y: g.pan.y + dy });
        }}
        onPointerUp={(e) => {
          const g = gesture.current;
          if (!g || g.pointer !== e.pointerId) return;
          gesture.current = null;
          const dx = e.clientX - g.origin.x,
            dy = e.clientY - g.origin.y;
          if (g.card && Math.hypot(dx, dy) >= 4)
            arrange("free", {
              id: g.card.id,
              delta: { x: Math.round(dx / view.k), y: Math.round(dy / view.k) },
            });
          setMoving(null);
        }}
        onLostPointerCapture={() => {
          gesture.current = null;
          setMoving(null);
        }}
      >
        {!cards.length && (
          <p className="graph-blank">Add a part to start your story.</p>
        )}
        <div
          className="graph-world"
          style={{
            transform: `translate(${view.x}px,${view.y}px) scale(${view.k})`,
          }}
        >
          <svg width="1" height="1" aria-hidden="true">
            {!moving &&
              guides.map((line, i) => (
                <line
                  className="graph-divider"
                  vectorEffect="non-scaling-stroke"
                  key={i}
                  {...line}
                />
              ))}
            {cards.map((c) => {
              const a = byId.get(c.parent);
              if (!a) return null;
              return (
                <path
                  key={c.id}
                  className={
                    c.id === selected || a.id === selected
                      ? "graph-path-active"
                      : ""
                  }
                  d={connector(visible(a), visible(c))}
                />
              );
            })}
            {chosen &&
              links.map(({ card, shared }) => {
                const a = visible(chosen),
                  b = visible(card);
                const start = a.x + width / 2,
                  end = b.x + width / 2;
                const bend =
                  start === end ? start + width * 1.45 : (start + end) / 2;
                return (
                  <path
                    key={card.id}
                    className="graph-suggestion"
                    style={{ strokeWidth: Math.min(5, 2 + shared.length) }}
                    d={`M${start},${a.y + height / 2} Q${bend},${(a.y + b.y) / 2 - 40} ${end},${b.y + height / 2}`}
                  />
                );
              })}
          </svg>
          {cards.map((raw) => {
            const c = visible(raw);
            return (
              <button
                key={c.id}
                data-card={c.id}
                data-level={c.level}
                className="graph-card"
                style={{
                  left: c.x,
                  top: c.y,
                  width,
                  height,
                  opacity:
                    query && !matchIds.has(c.id) && selected !== c.id ? 0.4 : 1,
                }}
                aria-pressed={selected === c.id}
                title={c.title}
                onDoubleClick={() => {
                  if (!disabled && c.level === "node") openNode(c.id);
                }}
                onClick={(e) => {
                  if (e.detail === 0 && !disabled) {
                    select(c.id);
                    locate(c);
                  }
                }}
              >
                <span>
                  {c.level} {String(c.number).padStart(2, "0")}
                  {c.locked ? " · Locked" : ""}
                  {c.suspended ? " · Paused" : ""}
                </span>
                <strong>{c.title}</strong>
              </button>
            );
          })}
        </div>
      </div>
      <footer>
        Drag to arrange freely. Use the right panel to change story order.
        Double-click a node to write.
      </footer>
    </section>
  );
}
