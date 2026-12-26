import { useEffect, useId, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { RotateCcw } from "lucide-react";
import { ExternalLink } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  CAMERA_DIRECTION,
  boundsOf,
  buildGeometrySolidMesh,
  chemicalSegments,
  dot3d,
  evaluateExpression,
  faceNormal,
  fitPoint,
  normalize3d,
  project3d,
  sampleFunction,
  visualLabel,
  type Bounds,
} from "@/lib/board-visuals";
import { fitImage } from "@/lib/board-layout";
import type {
  BoardDiagramNode,
  BoardDiagramNodeShape,
  BoardGeometrySolid,
  BoardVisual as BoardVisualModel,
} from "@/lib/whiteboard-tutor";

const PALETTE = ["#0066d6", "#008f5a", "#d94332", "#7137c8", "#c85a00"];
const FACE_LIGHT = normalize3d({ x: 0.35, y: 0.8, z: 0.5 });
const AXIS_COLORS = {
  x: "#d94332",
  y: "#008f5a",
  z: "#0066d6",
} as const;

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

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

interface DiagramNodeSize {
  width: number;
  height: number;
  textWidth: number;
  textHeight: number;
}

function diagramNodeSize(node: BoardDiagramNode): DiagramNodeSize {
  const shape = node.shape ?? "circle";
  const labelLength = node.label.length;
  if (shape === "circle") {
    const diameter = clamp(62, 48 + labelLength * 3.6, 112);
    return {
      width: diameter,
      height: diameter,
      textWidth: diameter - 12,
      textHeight: diameter - 12,
    };
  }
  if (shape === "diamond") {
    const width = clamp(96, labelLength * 7.4 + 44, 176);
    const charsPerLine = Math.max(8, Math.floor((width * 0.54) / 5.7));
    const lines = Math.max(1, Math.ceil(labelLength / charsPerLine));
    const height = clamp(68, lines * 13 + 30, 124);
    return {
      width,
      height,
      textWidth: width * 0.54,
      textHeight: height * 0.52,
    };
  }
  const width = clamp(78, labelLength * 6.2 + 28, 150);
  const charsPerLine = Math.max(8, Math.floor((width - 16) / 5.7));
  const lines = Math.max(1, Math.ceil(labelLength / charsPerLine));
  const height = Math.max(36, 20 + lines * 12);
  return {
    width,
    height,
    textWidth: width - 12,
    textHeight: height - 8,
  };
}

function clipDiagramPoint(
  center: { x: number; y: number },
  target: { x: number; y: number },
  size: DiagramNodeSize,
  shape: BoardDiagramNodeShape,
): { x: number; y: number } {
  const dx = target.x - center.x;
  const dy = target.y - center.y;
  const length = Math.hypot(dx, dy);
  if (length < 0.001) return center;
  const ux = dx / length;
  const uy = dy / length;
  const halfWidth = size.width / 2;
  const halfHeight = size.height / 2;
  let distance: number;
  if (shape === "circle") {
    distance = Math.min(halfWidth, halfHeight);
  } else if (shape === "diamond") {
    distance = 1 / (Math.abs(ux) / halfWidth + Math.abs(uy) / halfHeight);
  } else {
    const tx = Math.abs(ux) > 1e-6 ? halfWidth / Math.abs(ux) : Infinity;
    const ty = Math.abs(uy) > 1e-6 ? halfHeight / Math.abs(uy) : Infinity;
    distance = Math.min(tx, ty);
  }
  const gap = 4;
  return {
    x: center.x + ux * (distance + gap),
    y: center.y + uy * (distance + gap),
  };
}

function DiagramView({ visual, compact }: { visual: Extract<BoardVisualModel, { kind: "diagram" }>; compact?: boolean }) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const width = 420;
  const height = 250;
  const padding = 46;
  const layouts = visual.nodes.map((node) => {
    const size = diagramNodeSize(node);
    const rawX = padding + node.x * (width - padding * 2);
    const rawY = padding + node.y * (height - padding * 2);
    const x = clamp(rawX, 8 + size.width / 2, width - 8 - size.width / 2);
    const y = clamp(rawY, 8 + size.height / 2, height - 8 - size.height / 2);
    return { node, size, shape: node.shape ?? "circle", position: { x, y } };
  });
  const layoutById = new Map(layouts.map((layout) => [layout.node.id, layout]));

  const edgePaths = visual.edges.flatMap((edge, index) => {
    const fromLayout = layoutById.get(edge.from);
    const toLayout = layoutById.get(edge.to);
    if (!fromLayout || !toLayout) return [];
    const fromCenter = fromLayout.position;
    const toCenter = toLayout.position;
    const dx = toCenter.x - fromCenter.x;
    const dy = toCenter.y - fromCenter.y;
    const distance = Math.hypot(dx, dy) || 1;
    let control: { x: number; y: number } | null = null;
    if (edge.curved) {
      const bend = Math.min(46, Math.max(18, distance * 0.22));
      control = {
        x: clamp((fromCenter.x + toCenter.x) / 2 - (dy / distance) * bend, 14, width - 14),
        y: clamp((fromCenter.y + toCenter.y) / 2 + (dx / distance) * bend, 14, height - 14),
      };
    }
    const start = clipDiagramPoint(
      fromCenter,
      control ?? toCenter,
      fromLayout.size,
      fromLayout.shape,
    );
    const end = clipDiagramPoint(
      toCenter,
      control ?? fromCenter,
      toLayout.size,
      toLayout.shape,
    );
    const labelPoint = control
      ? {
          x: (start.x + 2 * control.x + end.x) / 4,
          y: (start.y + 2 * control.y + end.y) / 4,
        }
      : { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
    const color = edge.color ?? "hsl(var(--muted-foreground))";
    return [
      {
        edge,
        index,
        start,
        end,
        control,
        labelPoint,
        color,
      },
    ];
  });

  return (
    <Shell title={visual.title} caption={visual.caption} compact={compact}>
      <div className="flex items-center justify-end">
        <VisualBadge kind="diagram" />
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full" role="img" aria-label={visual.title ?? "Diagram"}>
        <defs>
          {edgePaths.map(({ edge, index, color }) => (
            <g key={`defs-${index}`}>
              {edge.arrow !== false && (
                <marker
                  id={`wb-arrow-${uid}-${index}`}
                  markerWidth="9"
                  markerHeight="9"
                  refX="8"
                  refY="4.5"
                  orient="auto"
                  markerUnits="userSpaceOnUse"
                >
                  <path d="M0 0 L9 4.5 L0 9 Z" fill={color} />
                </marker>
              )}
              {edge.arrow !== false && edge.bidirectional && (
                <marker
                  id={`wb-arrow-start-${uid}-${index}`}
                  markerWidth="9"
                  markerHeight="9"
                  refX="1"
                  refY="4.5"
                  orient="auto"
                  markerUnits="userSpaceOnUse"
                >
                  <path d="M9 0 L0 4.5 L9 9 Z" fill={color} />
                </marker>
              )}
            </g>
          ))}
        </defs>
        {edgePaths.map(({ edge, index, start, end, control, labelPoint, color }) => {
          const path = control
            ? `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} Q ${control.x.toFixed(2)} ${control.y.toFixed(2)} ${end.x.toFixed(2)} ${end.y.toFixed(2)}`
            : `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} L ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
          return (
            <g key={`edge-${edge.from}-${edge.to}-${index}`}>
              <path
                d={path}
                fill="none"
                stroke={color}
                strokeOpacity={0.7}
                strokeWidth={1.8}
                strokeLinecap="round"
                strokeDasharray={edge.dashed ? "5 4" : undefined}
                markerEnd={edge.arrow !== false ? `url(#wb-arrow-${uid}-${index})` : undefined}
                markerStart={
                  edge.arrow !== false && edge.bidirectional
                    ? `url(#wb-arrow-start-${uid}-${index})`
                    : undefined
                }
              />
              {edge.label && (
                <text
                  x={labelPoint.x}
                  y={labelPoint.y - 4}
                  textAnchor="middle"
                  fontSize={9.5}
                  fontWeight={600}
                  fill={color}
                  stroke="hsl(var(--card))"
                  strokeWidth={3}
                  strokeLinejoin="round"
                  paintOrder="stroke"
                >
                  {edge.label}
                </text>
              )}
            </g>
          );
        })}
        {layouts.map(({ node, size, shape, position }, index) => {
          const color = soft(node.color, index);
          const { x, y } = position;
          return (
            <g key={node.id} data-diagram-node={node.id} data-diagram-shape={shape}>
              {shape === "circle" ? (
                <circle
                  cx={x}
                  cy={y}
                  r={Math.min(size.width, size.height) / 2}
                  fill={color}
                  fillOpacity={0.14}
                  stroke={color}
                  strokeWidth={1.9}
                />
              ) : shape === "diamond" ? (
                <polygon
                  points={`${x},${y - size.height / 2} ${x + size.width / 2},${y} ${x},${y + size.height / 2} ${x - size.width / 2},${y}`}
                  fill={color}
                  fillOpacity={0.14}
                  stroke={color}
                  strokeWidth={1.9}
                  strokeLinejoin="round"
                />
              ) : (
                <rect
                  x={x - size.width / 2}
                  y={y - size.height / 2}
                  width={size.width}
                  height={size.height}
                  rx={shape === "pill" ? size.height / 2 : 9}
                  fill={color}
                  fillOpacity={0.14}
                  stroke={color}
                  strokeWidth={1.9}
                />
              )}
              <foreignObject
                x={x - size.textWidth / 2}
                y={y - size.textHeight / 2}
                width={size.textWidth}
                height={size.textHeight}
              >
                <div
                  className="flex h-full w-full items-center justify-center overflow-hidden text-center text-[10px] font-semibold leading-[1.15]"
                  style={{ color }}
                >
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
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const width = 420;
  const height = 280;
  const padding = 46;
  const solidEntries = (visual.solids ?? []).map((solid: BoardGeometrySolid, index: number) => ({
    solid,
    index,
    mesh: buildGeometrySolidMesh(solid),
  }));
  const fitPoints = [
    ...visual.points.map((point) => project3d(point.x, point.y, point.z)),
    ...solidEntries.flatMap(({ mesh }) =>
      mesh.vertices.map((vertex) => project3d(vertex.x, vertex.y, vertex.z)),
    ),
  ];

  let maxExtent = 0;
  for (const { solid } of solidEntries) {
    maxExtent = Math.max(
      maxExtent,
      solid.width ?? 0,
      solid.height ?? 0,
      solid.depth ?? 0,
      (solid.radius ?? 1) * 2,
    );
  }
  for (const point of visual.points) {
    maxExtent = Math.max(maxExtent, Math.abs(point.x), Math.abs(point.y), Math.abs(point.z));
  }
  const axisLength = clamp(maxExtent > 0 ? maxExtent * 0.95 : 2.4, 1.2, 6);
  const axes = visual.axes
    ? [
        {
          key: "x",
          color: AXIS_COLORS.x,
          end: { x: axisLength, y: 0, z: 0 },
        },
        {
          key: "y",
          color: AXIS_COLORS.y,
          end: { x: 0, y: axisLength, z: 0 },
        },
        {
          key: "z",
          color: AXIS_COLORS.z,
          end: { x: 0, y: 0, z: axisLength },
        },
      ]
    : [];
  for (const axis of axes) {
    fitPoints.push(project3d(0, 0, 0), project3d(axis.end.x, axis.end.y, axis.end.z));
  }

  const bounds = boundsOf(fitPoints);
  const spanX = bounds.maxX - bounds.minX || 1;
  const spanY = bounds.maxY - bounds.minY || 1;
  const scale = Math.min((width - padding * 2) / spanX, (height - padding * 2) / spanY);
  const mapPoint = (point: { x: number; y: number; z: number }) =>
    fitPoint(project3d(point.x, point.y, point.z), bounds, width, height, padding);
  const projectedPoints = new Map(
    visual.points.map((point) => [point.id, mapPoint(point)]),
  );
  const sortedSolidEntries = [...solidEntries].sort(
    (left, right) =>
      dot3d(left.mesh.center, CAMERA_DIRECTION) - dot3d(right.mesh.center, CAMERA_DIRECTION),
  );
  const projectedAxes = axes.map((axis) => ({
    ...axis,
    origin: mapPoint({ x: 0, y: 0, z: 0 }),
    tip: mapPoint(axis.end),
  }));
  const axisOrigin = projectedAxes[0]?.origin;

  return (
    <Shell title={visual.title} caption={visual.caption} compact={compact}>
      <div className="flex items-center justify-end">
        <VisualBadge kind="geometry3d" />
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full" role="img" aria-label={visual.title ?? "3D figure"}>
        <defs>
          {projectedAxes.map((axis) => (
            <marker
              key={`axis-def-${axis.key}`}
              id={`wb-axis-${uid}-${axis.key}`}
              markerWidth="8"
              markerHeight="8"
              refX="7"
              refY="4"
              orient="auto"
              markerUnits="userSpaceOnUse"
            >
              <path d="M0 0 L8 4 L0 8 Z" fill={axis.color} />
            </marker>
          ))}
        </defs>

        {projectedAxes.map((axis) => (
          <g key={`axis-${axis.key}`} data-axis={axis.key}>
            <line
              x1={axis.origin.x}
              y1={axis.origin.y}
              x2={axis.tip.x}
              y2={axis.tip.y}
              stroke={axis.color}
              strokeOpacity={0.62}
              strokeWidth={1.6}
              markerEnd={`url(#wb-axis-${uid}-${axis.key})`}
            />
            <text
              x={axis.tip.x + (axis.key === "z" ? -7 : 5)}
              y={axis.tip.y - (axis.key === "y" ? 7 : 4)}
              fontSize={10}
              fontWeight={700}
              fill={axis.color}
              stroke="hsl(var(--card))"
              strokeWidth={3}
              strokeLinejoin="round"
              paintOrder="stroke"
            >
              {axis.key}
            </text>
          </g>
        ))}
        {axisOrigin && visual.axes && (
          <circle
            cx={axisOrigin.x}
            cy={axisOrigin.y}
            r={2.4}
            fill="hsl(var(--foreground))"
            fillOpacity={0.65}
          />
        )}

        {sortedSolidEntries.map(({ solid, index, mesh }) => {
          const color = soft(solid.color, index);
          const baseOpacity = solid.opacity ?? 0.4;
          if (solid.kind === "sphere") {
            const radius = solid.radius ?? 1;
            const center = mapPoint(mesh.center);
            const radiusPx = Math.max(6, radius * scale);
            const labelY = center.y - radiusPx - 7;
            return (
              <g
                key={`solid-${index}`}
                data-solid={solid.kind}
                data-solid-label={solid.label}
              >
                <defs>
                  <radialGradient id={`wb-sphere-${uid}-${index}`} cx="34%" cy="28%" r="76%">
                    <stop offset="0%" stopColor={color} stopOpacity={Math.min(0.78, baseOpacity * 1.9)} />
                    <stop offset="56%" stopColor={color} stopOpacity={Math.min(0.62, baseOpacity * 1.15)} />
                    <stop offset="100%" stopColor={color} stopOpacity={Math.max(0.16, baseOpacity * 0.65)} />
                  </radialGradient>
                </defs>
                <circle
                  cx={center.x}
                  cy={center.y}
                  r={radiusPx}
                  fill={`url(#wb-sphere-${uid}-${index})`}
                  stroke={color}
                  strokeWidth={1.9}
                />
                <ellipse
                  cx={center.x}
                  cy={center.y}
                  rx={radiusPx * 0.98}
                  ry={radiusPx * 0.28}
                  fill="none"
                  stroke={color}
                  strokeOpacity={0.34}
                  strokeWidth={1}
                  strokeDasharray="4 3"
                />
                <ellipse
                  cx={center.x}
                  cy={center.y}
                  rx={radiusPx * 0.31}
                  ry={radiusPx * 0.97}
                  fill="none"
                  stroke={color}
                  strokeOpacity={0.24}
                  strokeWidth={1}
                  transform={`rotate(-10 ${center.x} ${center.y})`}
                />
                {solid.label && (
                  <text
                    x={center.x}
                    y={labelY}
                    textAnchor="middle"
                    fontSize={10}
                    fontWeight={700}
                    fill={color}
                    stroke="hsl(var(--card))"
                    strokeWidth={3}
                    strokeLinejoin="round"
                    paintOrder="stroke"
                  >
                    {solid.label}
                  </text>
                )}
              </g>
            );
          }

          const projectedVertices = mesh.vertices.map(mapPoint);
          const faceDetails = mesh.faces
            .map((ids) => {
              const worldPoints = ids.map((id) => mesh.vertices[id]);
              const rawNormal = faceNormal(worldPoints);
              if (!rawNormal) return null;
              const centroid = worldPoints.reduce(
                (sum, point) => ({
                  x: sum.x + point.x / worldPoints.length,
                  y: sum.y + point.y / worldPoints.length,
                  z: sum.z + point.z / worldPoints.length,
                }),
                { x: 0, y: 0, z: 0 },
              );
              const outward = {
                x: centroid.x - mesh.center.x,
                y: centroid.y - mesh.center.y,
                z: centroid.z - mesh.center.z,
              };
              const normal =
                dot3d(rawNormal, outward) < 0
                  ? { x: -rawNormal.x, y: -rawNormal.y, z: -rawNormal.z }
                  : rawNormal;
              const facing = dot3d(normal, CAMERA_DIRECTION);
              const light = Math.max(0, Math.min(1, dot3d(normal, FACE_LIGHT)));
              return {
                ids,
                visible: facing > 0.002,
                depth: dot3d(centroid, CAMERA_DIRECTION),
                opacity: Math.min(0.82, baseOpacity * (0.55 + 0.65 * light)),
              };
            })
            .filter((face): face is NonNullable<typeof face> => Boolean(face));
          const visibleFaces = faceDetails
            .filter((face) => face.visible)
            .sort((left, right) => left.depth - right.depth);

          const edgeFaces = new Map<
            string,
            { a: number; b: number; faces: Array<{ visible: boolean }> }
          >();
          for (const face of faceDetails) {
            for (let indexOnFace = 0; indexOnFace < face.ids.length; indexOnFace += 1) {
              const first = face.ids[indexOnFace];
              const second = face.ids[(indexOnFace + 1) % face.ids.length];
              const key = first < second ? `${first}-${second}` : `${second}-${first}`;
              const entry = edgeFaces.get(key) ?? {
                a: Math.min(first, second),
                b: Math.max(first, second),
                faces: [],
              };
              entry.faces.push({ visible: face.visible });
              edgeFaces.set(key, entry);
            }
          }
          const featureKeys = new Set(
            mesh.featureEdges.map(([first, second]) =>
              first < second ? `${first}-${second}` : `${second}-${first}`,
            ),
          );
          const edges: Array<{ a: number; b: number; visible: boolean }> = [];
          for (const [key, entry] of edgeFaces) {
            const isFeature = featureKeys.has(key);
            const visibleCount = entry.faces.filter((face) => face.visible).length;
            const visible = visibleCount > 0;
            const isSilhouette =
              mesh.smooth && visibleCount > 0 && visibleCount < entry.faces.length;
            if (!isFeature && !isSilhouette) continue;
            edges.push({ a: entry.a, b: entry.b, visible });
          }
          const hiddenEdges = edges.filter((edge) => !edge.visible);
          const visibleEdges = edges.filter((edge) => edge.visible);
          const topY = Math.max(...mesh.vertices.map((vertex) => vertex.y));
          const labelAnchor = mapPoint({
            x: mesh.center.x,
            y: topY + Math.max(0.08, (solid.height ?? (solid.radius ?? 1) * 2) * 0.04),
            z: mesh.center.z,
          });

          return (
            <g
              key={`solid-${index}`}
              data-solid={solid.kind}
              data-solid-label={solid.label}
            >
              {hiddenEdges.map((edge, edgeIndex) => {
                const from = projectedVertices[edge.a];
                const to = projectedVertices[edge.b];
                return (
                  <line
                    key={`hidden-${edgeIndex}`}
                    x1={from.x}
                    y1={from.y}
                    x2={to.x}
                    y2={to.y}
                    stroke={color}
                    strokeOpacity={0.34}
                    strokeWidth={1.15}
                    strokeLinecap="round"
                    strokeDasharray="4 4"
                  />
                );
              })}
              {visibleFaces.map((face, faceIndex) => (
                <polygon
                  key={`face-${faceIndex}`}
                  points={face.ids
                    .map((id) => `${projectedVertices[id].x.toFixed(2)},${projectedVertices[id].y.toFixed(2)}`)
                    .join(" ")}
                  fill={color}
                  fillOpacity={face.opacity}
                  stroke={mesh.smooth ? color : "none"}
                  strokeOpacity={mesh.smooth ? 0.16 : undefined}
                  strokeWidth={mesh.smooth ? 0.6 : undefined}
                  strokeLinejoin="round"
                />
              ))}
              {visibleEdges.map((edge, edgeIndex) => {
                const from = projectedVertices[edge.a];
                const to = projectedVertices[edge.b];
                return (
                  <line
                    key={`visible-${edgeIndex}`}
                    x1={from.x}
                    y1={from.y}
                    x2={to.x}
                    y2={to.y}
                    stroke={color}
                    strokeOpacity={0.92}
                    strokeWidth={1.75}
                    strokeLinecap="round"
                  />
                );
              })}
              {solid.label && (
                <text
                  x={labelAnchor.x}
                  y={labelAnchor.y}
                  textAnchor="middle"
                  fontSize={10}
                  fontWeight={700}
                  fill={color}
                  stroke="hsl(var(--card))"
                  strokeWidth={3}
                  strokeLinejoin="round"
                  paintOrder="stroke"
                >
                  {solid.label}
                </text>
              )}
            </g>
          );
        })}

        {visual.edges.map((edge, index) => {
          const from = projectedPoints.get(edge.from);
          const to = projectedPoints.get(edge.to);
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
                  stroke="hsl(var(--card))"
                  strokeWidth={3}
                  strokeLinejoin="round"
                  paintOrder="stroke"
                >
                  {edge.label}
                </text>
              )}
            </g>
          );
        })}
        {visual.points.map((point, index) => {
          const position = projectedPoints.get(point.id);
          if (!position) return null;
          const color = soft(point.color, index);
          return (
            <g key={point.id}>
              <circle
                cx={position.x}
                cy={position.y}
                r={3.4}
                fill={color}
                stroke="hsl(var(--card))"
                strokeWidth={1.1}
              />
              {point.label && (
                <text
                  x={position.x + 5}
                  y={position.y - 4}
                  fontSize={9.5}
                  fill={color}
                  fontWeight={600}
                  stroke="hsl(var(--card))"
                  strokeWidth={3}
                  strokeLinejoin="round"
                  paintOrder="stroke"
                >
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
