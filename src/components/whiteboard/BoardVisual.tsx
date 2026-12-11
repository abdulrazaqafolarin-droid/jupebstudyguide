import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { RotateCcw } from "lucide-react";
import { ExternalLink } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  boundsOf,
  chemicalSegments,
  evaluateExpression,
  fitPoint,
  project3d,
  sampleFunction,
  visualLabel,
  type Bounds,
} from "@/lib/board-visuals";
import { fitImage } from "@/lib/board-layout";
import type { BoardVisual as BoardVisualModel } from "@/lib/whiteboard-tutor";

const PALETTE = ["#0066d6", "#008f5a", "#d94332", "#7137c8", "#c85a00"];

function soft(value: string | undefined, index = 0): string {
  return value ?? PALETTE[index % PALETTE.length];
}

function Shell({
  title,
  caption,
  children,
  compact,
  className,
}: {
  title?: string;
  caption?: string;
  children: ReactNode;
  compact?: boolean;
  className?: string;
}) {
  return (
    <figure
      className={cn(
        "mt-1.5 overflow-hidden rounded-xl border border-border/60 bg-background/45",
        compact ? "p-1.5" : "p-2",
        className,
      )}
    >
      {title && (
        <figcaption className="mb-1 flex items-center gap-1.5 px-0.5">
          <span className="text-[9px] font-semibold uppercase tracking-[0.14em] text-muted-foreground/80">
            {title}
          </span>
        </figcaption>
      )}
      {children}
      {caption && (
        <p className="mt-1 px-0.5 text-[10px] leading-snug text-muted-foreground">{caption}</p>
      )}
    </figure>
  );
}

function VisualBadge({ kind }: { kind: BoardVisualModel["kind"] }) {
  return (
    <span className="ml-auto rounded-full border border-border/60 bg-card/70 px-1.5 py-0.5 text-[8px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
      {visualLabel(kind)}
    </span>
  );
}

function DiagramView({ visual, compact }: { visual: Extract<BoardVisualModel, { kind: "diagram" }>; compact?: boolean }) {
  const width = 420;
  const height = 250;
  const padding = 46;
  const positions = new Map(
    visual.nodes.map((node) => [
      node.id,
      {
        x: padding + node.x * (width - padding * 2),
        y: padding + node.y * (height - padding * 2),
      },
    ]),
  );
  return (
    <Shell title={visual.title} caption={visual.caption} compact={compact}>
      <div className="flex items-center justify-end">
        <VisualBadge kind="diagram" />
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full" role="img" aria-label={visual.title ?? "Diagram"}>
        <defs>
          <marker id="wb-arrow-diagram" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
            <path d="M0 0 L8 4 L0 8 Z" fill="hsl(var(--muted-foreground))" />
          </marker>
        </defs>
        {visual.edges.map((edge, index) => {
          const from = positions.get(edge.from);
          const to = positions.get(edge.to);
          if (!from || !to) return null;
          const midX = (from.x + to.x) / 2;
          const midY = (from.y + to.y) / 2;
          return (
            <g key={`${edge.from}-${edge.to}-${index}`}>
              <line
                x1={from.x}
                y1={from.y}
                x2={to.x}
                y2={to.y}
                stroke="hsl(var(--muted-foreground))"
                strokeOpacity={0.55}
                strokeWidth={1.6}
                strokeDasharray={edge.dashed ? "5 4" : undefined}
                markerEnd={edge.arrow ? "url(#wb-arrow-diagram)" : undefined}
              />
              {edge.label && (
                <text
                  x={midX}
                  y={midY - 4}
                  textAnchor="middle"
                  fontSize={10}
                  fill="hsl(var(--muted-foreground))"
                >
                  {edge.label}
                </text>
              )}
            </g>
          );
        })}
        {visual.nodes.map((node, index) => {
          const position = positions.get(node.id);
          if (!position) return null;
          const color = soft(node.color, index);
          const boxWidth = Math.min(130, Math.max(78, node.label.length * 7.2));
          return (
            <g key={node.id}>
              {node.shape === "circle" ? (
                <circle cx={position.x} cy={position.y} r={30} fill={`${color}18`} stroke={color} strokeWidth={1.8} />
              ) : (
                <rect
                  x={position.x - boxWidth / 2}
                  y={position.y - 19}
                  width={boxWidth}
                  height={38}
                  rx={node.shape === "pill" ? 19 : 9}
                  fill={`${color}18`}
                  stroke={color}
                  strokeWidth={1.8}
                />
              )}
              <foreignObject x={position.x - boxWidth / 2} y={position.y - 18} width={boxWidth} height={36}>
                <div className="flex h-full items-center justify-center px-1 text-center text-[10px] font-semibold leading-tight" style={{ color }}>
                  {node.label}
                </div>
              </foreignObject>
            </g>
          );
        })}
      </svg>
    </Shell>
  );
}

function GraphView({ visual, compact }: { visual: Extract<BoardVisualModel, { kind: "graph" }>; compact?: boolean }) {
  const width = 420;
  const height = 250;
  const padding = 34;
  const xMin = visual.xMin ?? -5;
  const xMax = visual.xMax ?? 5;
  const sampled = useMemo(
    () => visual.functions.map((fn) => sampleFunction(fn.expression, xMin, xMax, 180)),
    [visual.functions, xMin, xMax],
  );
  const valid = sampled.flat().filter((point): point is { x: number; y: number } => Boolean(point));
  const auto = boundsOf([
    ...valid,
    ...(visual.points ?? []).map((point) => ({ x: point.x, y: point.y })),
    { x: xMin, y: 0 },
    { x: xMax, y: 0 },
  ]);
  const yMin = visual.yMin ?? auto.minY;
  const yMax = visual.yMax ?? auto.maxY;
  const bounds: Bounds = { minX: xMin, maxX: xMax, minY: yMin, maxY: yMax };
  const map = (point: { x: number; y: number }) =>
    fitPoint(point, bounds, width, height, padding);
  const ticksX = 5;
  const ticksY = 5;
  const origin = map({ x: 0, y: 0 });

  return (
    <Shell title={visual.title} caption={visual.caption} compact={compact}>
      <div className="flex items-center justify-end">
        <VisualBadge kind="graph" />
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full" role="img" aria-label={visual.title ?? "Graph"}>
        {Array.from({ length: ticksX + 1 }, (_, index) => {
          const value = xMin + ((xMax - xMin) * index) / ticksX;
          const position = map({ x: value, y: 0 });
          return (
            <g key={`gx-${index}`}>
              <line
                x1={position.x}
                y1={padding}
                x2={position.x}
                y2={height - padding}
                stroke="hsl(var(--border))"
                strokeOpacity={0.55}
                strokeWidth={0.8}
              />
              <text x={position.x} y={height - padding + 12} textAnchor="middle" fontSize={8.5} fill="hsl(var(--muted-foreground))">
                {Number(value.toFixed(1))}
              </text>
            </g>
          );
        })}
        {Array.from({ length: ticksY + 1 }, (_, index) => {
          const value = yMin + ((yMax - yMin) * index) / ticksY;
          const position = map({ x: 0, y: value });
          return (
            <g key={`gy-${index}`}>
              <line
                x1={padding}
                y1={position.y}
                x2={width - padding}
                y2={position.y}
                stroke="hsl(var(--border))"
                strokeOpacity={0.55}
                strokeWidth={0.8}
              />
              <text x={padding - 5} y={position.y + 3} textAnchor="end" fontSize={8.5} fill="hsl(var(--muted-foreground))">
                {Number(value.toFixed(1))}
              </text>
            </g>
          );
        })}
        <line x1={padding} y1={origin.y} x2={width - padding} y2={origin.y} stroke="hsl(var(--foreground))" strokeOpacity={0.4} strokeWidth={1.2} />
        <line x1={origin.x} y1={padding} x2={origin.x} y2={height - padding} stroke="hsl(var(--foreground))" strokeOpacity={0.4} strokeWidth={1.2} />
        {sampled.map((points, functionIndex) => {
          const fn = visual.functions[functionIndex];
          const color = soft(fn.color, functionIndex);
          let path = "";
          let drawing = false;
          points.forEach((point) => {
            if (!point) {
              drawing = false;
              return;
            }
            const mapped = map(point);
            path += `${drawing ? " L" : " M"} ${mapped.x.toFixed(2)} ${mapped.y.toFixed(2)}`;
            drawing = true;
          });
          return (
            <g key={`fn-${functionIndex}`}>
              <path d={path.trim()} fill="none" stroke={color} strokeWidth={2.1} strokeLinecap="round" strokeLinejoin="round" />
              <text x={padding + 4} y={padding + 12 + functionIndex * 12} fontSize={9} fill={color} fontWeight={600}>
                {fn.label}
              </text>
            </g>
          );
        })}
        {(visual.points ?? []).map((point, index) => {
          const mapped = map(point);
          const color = soft(point.color, index);
          return (
            <g key={`pt-${index}`}>
              <circle cx={mapped.x} cy={mapped.y} r={3.2} fill={color} stroke="hsl(var(--card))" strokeWidth={1.3} />
              {point.label && (
                <text x={mapped.x + 5} y={mapped.y - 4} fontSize={9} fill={color} fontWeight={600}>
                  {point.label}
                </text>
              )}
            </g>
          );
        })}
        {visual.xLabel && (
          <text x={width - padding} y={height - 6} textAnchor="end" fontSize={9} fill="hsl(var(--muted-foreground))">
            {visual.xLabel}
          </text>
        )}
        {visual.yLabel && (
          <text x={10} y={padding - 6} fontSize={9} fill="hsl(var(--muted-foreground))">
            {visual.yLabel}
          </text>
        )}
      </svg>
    </Shell>
  );
}

function Geometry3dView({ visual, compact }: { visual: Extract<BoardVisualModel, { kind: "geometry3d" }>; compact?: boolean }) {
  const width = 420;
  const height = 270;
  const projected = visual.points.map((point) => ({ ...point, ...project3d(point.x, point.y, point.z) }));
  const bounds = boundsOf(projected);
  const positions = new Map(projected.map((point) => [point.id, fitPoint(point, bounds, width, height, 34)]));
  return (
    <Shell title={visual.title} caption={visual.caption} compact={compact}>
      <div className="flex items-center justify-end">
        <VisualBadge kind="geometry3d" />
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full" role="img" aria-label={visual.title ?? "3D figure"}>
        {visual.edges.map((edge, index) => {
          const from = positions.get(edge.from);
          const to = positions.get(edge.to);
          if (!from || !to) return null;
          return (
            <g key={`e-${edge.from}-${edge.to}-${index}`}>
              <line
                x1={from.x}
                y1={from.y}
                x2={to.x}
                y2={to.y}
                stroke="hsl(var(--primary))"
                strokeOpacity={edge.dashed ? 0.35 : 0.72}
                strokeWidth={1.8}
                strokeDasharray={edge.dashed ? "5 4" : undefined}
              />
              {edge.label && (
                <text
                  x={(from.x + to.x) / 2}
                  y={(from.y + to.y) / 2 - 3}
                  textAnchor="middle"
                  fontSize={9}
                  fill="hsl(var(--muted-foreground))"
                >
                  {edge.label}
                </text>
              )}
            </g>
          );
        })}
        {projected.map((point, index) => {
          const position = positions.get(point.id);
          if (!position) return null;
          const color = soft(point.color, index);
          return (
            <g key={point.id}>
              <circle cx={position.x} cy={position.y} r={3.4} fill={color} />
              {point.label && (
                <text x={position.x + 5} y={position.y - 4} fontSize={9.5} fill={color} fontWeight={600}>
                  {point.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </Shell>
  );
}

function TableView({ visual, compact }: { visual: Extract<BoardVisualModel, { kind: "table" }>; compact?: boolean }) {
  return (
    <Shell title={visual.title} caption={visual.caption} compact={compact}>
      <div className="flex items-center justify-end">
        <VisualBadge kind="table" />
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-[11px]">
          <thead>
            <tr>
              {visual.headers.map((header, index) => (
                <th
                  key={`h-${index}`}
                  className="border-b border-border/70 bg-secondary/40 px-2 py-1.5 font-semibold text-foreground/90"
                >
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visual.rows.map((row, rowIndex) => (
              <tr key={`r-${rowIndex}`}>
                {row.map((cell, cellIndex) => (
                  <td
                    key={`c-${rowIndex}-${cellIndex}`}
                    className="border-b border-border/40 px-2 py-1.5 align-top text-foreground/80"
                  >
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}

function ChemistryView({ visual, compact }: { visual: Extract<BoardVisualModel, { kind: "chemistry" }>; compact?: boolean }) {
  const segments = useMemo(() => chemicalSegments(visual.equation), [visual.equation]);
  return (
    <Shell title={visual.title} caption={visual.caption} compact={compact}>
      <div className="flex items-center justify-end">
        <VisualBadge kind="chemistry" />
      </div>
      <div className="flex flex-wrap items-center justify-center gap-x-0.5 px-2 py-2 text-center font-mono text-[15px] font-semibold leading-relaxed">
        {segments.map((segment, index) => (
          <span
            key={`seg-${index}`}
            className={cn(
              segment.arrow && "mx-1 text-primary",
              segment.subscript && "translate-y-[0.35em] text-[11px]",
            )}
          >
            {segment.text}
          </span>
        ))}
      </div>
      {visual.conditions && (
        <p className="pb-1 text-center text-[10px] text-muted-foreground">{visual.conditions}</p>
      )}
    </Shell>
  );
}

function InteractiveView({ visual, compact }: { visual: Extract<BoardVisualModel, { kind: "interactive" }>; compact?: boolean }) {
  const initial = useMemo(
    () => Object.fromEntries(visual.controls.map((control) => [control.id, control.value])),
    [visual.controls],
  );
  const [values, setValues] = useState<Record<string, number>>(initial);
  useEffect(() => {
    setValues(initial);
  }, [initial]);
  const readouts = visual.readouts.map((readout) => ({
    ...readout,
    value: evaluateExpression(readout.expression, values),
  }));
  return (
    <Shell title={visual.title} caption={visual.caption} compact={compact}>
      <div className="flex items-center justify-end gap-1">
        <VisualBadge kind="interactive" />
        <button
          type="button"
          onClick={() => setValues(initial)}
          className="inline-flex items-center gap-1 rounded-full border border-border/60 px-1.5 py-0.5 text-[8px] font-semibold text-muted-foreground"
          aria-label="Reset simulation"
        >
          <RotateCcw className="h-2.5 w-2.5" />
          Reset
        </button>
      </div>
      {visual.description && (
        <p className="mt-1 px-0.5 text-[10.5px] leading-snug text-muted-foreground">{visual.description}</p>
      )}
      <div className="mt-1.5 space-y-2">
        {visual.controls.map((control) => (
          <label key={control.id} className="block">
            <span className="flex items-center justify-between gap-2 text-[10px] font-medium text-foreground/80">
              <span>{control.label}</span>
              <span className="font-mono tabular-nums text-primary">
                {values[control.id]?.toFixed(control.step < 1 ? 2 : 0)}
                {control.unit ? ` ${control.unit}` : ""}
              </span>
            </span>
            <input
              type="range"
              min={control.min}
              max={control.max}
              step={control.step}
              value={values[control.id] ?? control.value}
              onChange={(event) =>
                setValues((previous) => ({ ...previous, [control.id]: Number(event.target.value) }))
              }
              className="mt-1 h-1.5 w-full cursor-pointer appearance-none rounded-full bg-secondary accent-[hsl(var(--primary))]"
              aria-label={control.label}
            />
          </label>
        ))}
      </div>
      {readouts.length > 0 && (
        <div className="mt-2 grid grid-cols-2 gap-1.5">
          {readouts.map((readout) => (
            <div key={readout.label} className="rounded-lg border border-border/55 bg-card/70 px-2 py-1.5">
              <p className="text-[8.5px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                {readout.label}
              </p>
              <p className="mt-0.5 font-mono text-[13px] font-bold tabular-nums text-foreground">
                {readout.value === null ? "—" : Number(readout.value.toFixed(3))}
                {readout.unit ? ` ${readout.unit}` : ""}
              </p>
            </div>
          ))}
        </div>
      )}
    </Shell>
  );
}

function TimelineView({ visual, compact }: { visual: Extract<BoardVisualModel, { kind: "timeline" }>; compact?: boolean }) {
  return (
    <Shell title={visual.title} caption={visual.caption} compact={compact}>
      <div className="flex items-center justify-end">
        <VisualBadge kind="timeline" />
      </div>
      <ol className="relative mt-1 space-y-1.5 pl-5">
        <span className="absolute bottom-1 left-[7px] top-1 w-px bg-border" aria-hidden="true" />
        {visual.steps.map((step, index) => (
          <li key={`${step.label}-${index}`} className="relative">
            <span className="absolute -left-5 top-0.5 grid h-3.5 w-3.5 place-items-center rounded-full border border-primary/40 bg-card text-[8px] font-bold text-primary">
              {index + 1}
            </span>
            <p className="text-[11.5px] font-semibold leading-snug">{step.label}</p>
            {step.detail && <p className="text-[10px] leading-snug text-muted-foreground">{step.detail}</p>}
          </li>
        ))}
      </ol>
    </Shell>
  );
}

function ImageView({ visual, compact }: { visual: Extract<BoardVisualModel, { kind: "image" }>; compact?: boolean }) {
  const size = fitImage(528, 360);
  const [failed, setFailed] = useState(false);
  const [nonce, setNonce] = useState(0);
  const [decision, setDecision] = useState<"pending" | "added" | "hidden">(
    visual.confirm ? "pending" : "added",
  );

  useEffect(() => {
    setFailed(false);
    setDecision(visual.confirm ? "pending" : "added");
  }, [visual.src, visual.confirm]);

  return (
    <Shell title={visual.title} caption={visual.caption} compact={compact}>
      <div className="flex items-center justify-end">
        <VisualBadge kind="image" />
      </div>
      {decision === "pending" ? (
        <div className="flex min-h-28 flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-primary/35 bg-primary/[0.04] px-4 py-3 text-center">
          <p className="text-[11.5px] font-semibold">Add this illustration to the board?</p>
          <p className="text-[10px] leading-snug text-muted-foreground">
            The tutor generated a visual explanation. You choose whether it becomes part of the lesson.
          </p>
          <div className="mt-1 flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setDecision("added")}
              className="inline-flex min-h-7 items-center rounded-full bg-primary px-3 text-[10px] font-semibold text-primary-foreground transition-transform active:scale-[0.98]"
            >
              Add illustration
            </button>
            <button
              type="button"
              onClick={() => setDecision("hidden")}
              className="inline-flex min-h-7 items-center rounded-full px-2.5 text-[10px] font-semibold text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
            >
              Not now
            </button>
          </div>
        </div>
      ) : decision === "hidden" ? (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-border/50 bg-background/50 px-2.5 py-2">
          <p className="text-[10px] text-muted-foreground">Illustration not added to the board.</p>
          <button
            type="button"
            onClick={() => setDecision("added")}
            className="shrink-0 text-[10px] font-semibold text-primary underline decoration-primary/40 underline-offset-2"
          >
            Show
          </button>
        </div>
      ) : failed ? (
        <div className="flex min-h-32 flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-border/70 bg-background/55 px-4 text-center">
          <p className="text-[11px] font-semibold">The figure could not load.</p>
          <button
            type="button"
            onClick={() => {
              setFailed(false);
              setNonce((value) => value + 1);
            }}
            className="inline-flex min-h-7 items-center gap-1 rounded-full border border-border/60 px-2.5 text-[10px] font-semibold transition-colors hover:bg-secondary"
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
            Refresh
          </button>
        </div>
      ) : (
        <img
          key={nonce}
          src={visual.src}
          alt={visual.alt ?? visual.title ?? "Board figure"}
          loading="lazy"
          onError={() => setFailed(true)}
          className="mx-auto h-auto w-full rounded-lg object-contain"
          style={{ maxWidth: size.width, maxHeight: size.height }}
        />
      )}
    </Shell>
  );
}

const EMBED_READY_TIMEOUT_MS = 45_000;

function EmbedView({ visual, compact }: { visual: Extract<BoardVisualModel, { kind: "embed" }>; compact?: boolean }) {
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [nonce, setNonce] = useState(0);
  const height = visual.height ?? 280;

  useEffect(() => {
    setStatus("loading");
    const timer = window.setTimeout(() => {
      setStatus((value) => (value === "loading" ? "error" : value));
    }, EMBED_READY_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [visual.url, nonce]);

  return (
    <Shell title={visual.title} caption={visual.caption} compact={compact}>
      <div className="flex items-center justify-end">
        <VisualBadge kind="embed" />
      </div>
      <div className="relative mt-1 overflow-hidden rounded-lg border border-border/55 bg-background/55" style={{ height }}>
        {status !== "error" && (
          <iframe
            key={nonce}
            src={visual.url}
            title={visual.title ?? "Interactive lesson"}
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-presentation"
            allow="fullscreen; accelerometer; gyroscope"
            referrerPolicy="no-referrer"
            loading="lazy"
            className="h-full w-full border-0"
            onLoad={() => setStatus("ready")}
          />
        )}

        {status === "loading" && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center gap-2 bg-background/90 px-2.5 py-1.5 backdrop-blur">
            <span className="h-1 flex-1 overflow-hidden rounded-full bg-secondary">
              <span className="block h-full w-2/3 animate-pulse rounded-full bg-primary/70" />
            </span>
            <span className="text-[9px] font-medium text-muted-foreground">Loading the model…</span>
          </div>
        )}

        {status === "error" && (
          <div className="flex h-full flex-col items-center justify-center gap-1.5 px-4 text-center">
            <p className="text-[11.5px] font-semibold">The model could not load on this device.</p>
            <p className="text-[10px] leading-snug text-muted-foreground">
              Check the connection, or open it in the browser.
            </p>
            <div className="mt-1 flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setStatus("loading");
                  setNonce((value) => value + 1);
                }}
                className="inline-flex min-h-7 items-center gap-1 rounded-full border border-border/60 px-2.5 text-[10px] font-semibold transition-colors hover:bg-secondary"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                Retry
              </button>
              <a
                href={visual.url}
                target="_blank"
                rel="noreferrer noopener"
                className="inline-flex min-h-7 items-center gap-1 rounded-full border border-border/60 px-2.5 text-[10px] font-semibold transition-colors hover:bg-secondary"
              >
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
                Open
              </a>
            </div>
          </div>
        )}
      </div>
    </Shell>
  );
}

/** Renders every visual tool the tutor can put on the paper. */
export function BoardVisual({ visual, compact = false }: { visual: BoardVisualModel; compact?: boolean }) {
  switch (visual.kind) {
    case "diagram":
      return <DiagramView visual={visual} compact={compact} />;
    case "graph":
      return <GraphView visual={visual} compact={compact} />;
    case "geometry3d":
      return <Geometry3dView visual={visual} compact={compact} />;
    case "table":
      return <TableView visual={visual} compact={compact} />;
    case "chemistry":
      return <ChemistryView visual={visual} compact={compact} />;
    case "interactive":
      return <InteractiveView visual={visual} compact={compact} />;
    case "timeline":
      return <TimelineView visual={visual} compact={compact} />;
    case "image":
      return <ImageView visual={visual} compact={compact} />;
    case "embed":
      return <EmbedView visual={visual} compact={compact} />;
  }
}
