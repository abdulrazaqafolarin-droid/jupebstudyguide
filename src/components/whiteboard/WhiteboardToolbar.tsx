import {
  ArrowUpRight,
  Check,
  Circle,
  Download,
  Eraser,
  Grid3X3,
  Hand,
  Highlighter,
  Loader2,
  Minus,
  Pen,
  Redo2,
  RotateCcw,
  Sparkles,
  Square,
  Trash2,
  Type,
  Undo2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  type WhiteboardBackground,
  type WhiteboardTool,
} from "@/lib/whiteboard";

const TOOLS: Array<{ tool: WhiteboardTool; label: string; icon: typeof Pen; shortcut: string }> = [
  { tool: "pen", label: "Pen", icon: Pen, shortcut: "P" },
  { tool: "highlighter", label: "Highlighter", icon: Highlighter, shortcut: "H" },
  { tool: "eraser", label: "Eraser", icon: Eraser, shortcut: "E" },
  { tool: "line", label: "Line", icon: Minus, shortcut: "L" },
  { tool: "rectangle", label: "Rectangle", icon: Square, shortcut: "R" },
  { tool: "ellipse", label: "Ellipse", icon: Circle, shortcut: "O" },
  { tool: "arrow", label: "Arrow", icon: ArrowUpRight, shortcut: "A" },
  { tool: "text", label: "Text", icon: Type, shortcut: "T" },
  { tool: "pan", label: "Move", icon: Hand, shortcut: "V" },
];

const COLORS = [
  { value: "#1f2937", name: "Ink black" },
  { value: "#b45309", name: "Amber" },
  { value: "#b91c1c", name: "Red" },
  { value: "#047857", name: "Green" },
  { value: "#1d4ed8", name: "Blue" },
  { value: "#6d28d9", name: "Violet" },
  { value: "#be185d", name: "Pink" },
];

const BACKGROUNDS: Array<{ value: WhiteboardBackground; label: string }> = [
  { value: "grid", label: "Grid" },
  { value: "graph", label: "Graph" },
  { value: "axes", label: "Axes" },
  { value: "ruled", label: "Ruled" },
  { value: "dots", label: "Dots" },
  { value: "planner", label: "Planner" },
  { value: "blank", label: "Blank" },
];

interface WhiteboardToolbarProps {
  tool: WhiteboardTool;
  onToolChange: (tool: WhiteboardTool) => void;
  color: string;
  onColorChange: (color: string) => void;
  width: number;
  onWidthChange: (width: number) => void;
  background: WhiteboardBackground;
  onBackgroundChange: (background: WhiteboardBackground) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onClear: () => void;
  onExport: () => void;
  onFit: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetZoom: () => void;
  zoom: number;
  savedState: "idle" | "saving" | "saved" | "error";
  onAskAI: () => void;
}

function ToolButton({
  active,
  label,
  shortcut,
  onClick,
  children,
}: {
  active: boolean;
  label: string;
  shortcut: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`${label} (${shortcut})`}
      aria-pressed={active}
      title={`${label} · ${shortcut}`}
      className={cn(
        "inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition-[background-color,border-color,color,transform] duration-150 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:active:scale-100",
        active
          ? "border-primary/50 bg-primary/15 text-primary shadow-sm"
          : "border-transparent bg-transparent text-muted-foreground hover:border-border hover:bg-secondary/60 hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

function IconButton({
  label,
  onClick,
  disabled,
  children,
  className,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className={cn(
        "inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground transition-[background-color,color,transform] duration-150 hover:bg-secondary/70 hover:text-foreground active:scale-95 disabled:cursor-not-allowed disabled:opacity-35 disabled:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background",
        className,
      )}
    >
      {children}
    </button>
  );
}

export function WhiteboardToolbar({
  tool,
  onToolChange,
  color,
  onColorChange,
  width,
  onWidthChange,
  background,
  onBackgroundChange,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onClear,
  onExport,
  onFit,
  onZoomIn,
  onZoomOut,
  onResetZoom,
  zoom,
  savedState,
  onAskAI,
}: WhiteboardToolbarProps) {
  return (
    <div className="rounded-2xl border border-border/70 bg-card/85 p-2.5 shadow-sm backdrop-blur-sm">
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <div className="flex items-center gap-1 rounded-xl bg-secondary/45 p-1">
          {TOOLS.map(({ tool: value, label, icon: Icon, shortcut }) => (
            <ToolButton
              key={value}
              active={tool === value}
              label={label}
              shortcut={shortcut}
              onClick={() => onToolChange(value)}
            >
              <Icon className="h-[18px] w-[18px]" strokeWidth={1.9} />
            </ToolButton>
          ))}
        </div>

        <span className="mx-1 h-7 w-px shrink-0 bg-border" aria-hidden="true" />

        <div className="flex items-center gap-1">
          {COLORS.map((swatch) => (
            <button
              key={swatch.value}
              type="button"
              onClick={() => onColorChange(swatch.value)}
              aria-label={`Ink colour ${swatch.name}`}
              aria-pressed={color.toLowerCase() === swatch.value.toLowerCase()}
              className={cn(
                "relative h-8 w-8 shrink-0 rounded-full border transition-transform duration-150 hover:scale-110",
                "after:absolute after:-inset-1.5 after:content-['']",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 focus-visible:ring-offset-background",
                color.toLowerCase() === swatch.value.toLowerCase()
                  ? "scale-110 border-foreground/70 ring-2 ring-primary/40"
                  : "border-black/10",
              )}
              style={{ backgroundColor: swatch.value }}
            >
              {color.toLowerCase() === swatch.value.toLowerCase() && (
                <Check className="mx-auto h-4 w-4 text-white/90" aria-hidden="true" />
              )}
            </button>
          ))}
          <label
            className="relative inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-full border border-dashed border-border text-[10px] font-bold text-muted-foreground hover:border-primary hover:text-primary"
            title="Custom ink colour"
          >
            +
            <input
              type="color"
              value={color}
              onChange={(event) => onColorChange(event.target.value)}
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              aria-label="Choose a custom ink colour"
            />
          </label>
        </div>

        <span className="mx-1 h-7 w-px shrink-0 bg-border" aria-hidden="true" />

        <label className="flex shrink-0 items-center gap-1.5 rounded-lg px-1 text-[11px] font-medium text-muted-foreground">
          <span className="hidden sm:inline">Size</span>
          <input
            type="range"
            min={1}
            max={24}
            step={1}
            value={Math.round(width)}
            onChange={(event) => onWidthChange(Number(event.target.value))}
            className="h-1.5 w-20 cursor-pointer accent-primary"
            aria-label="Stroke size"
          />
          <span className="w-5 tabular-nums text-foreground">{Math.round(width)}</span>
        </label>

        <span className="mx-1 h-7 w-px shrink-0 bg-border" aria-hidden="true" />

        <div className="flex shrink-0 items-center gap-1">
          <Grid3X3 className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          <select
            value={background}
            onChange={(event) => onBackgroundChange(event.target.value as WhiteboardBackground)}
            aria-label="Board background"
            className="h-8 rounded-lg border border-border/70 bg-background/70 px-2 text-xs font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            {BACKGROUNDS.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </div>
      </div>

      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1.5 border-t border-border/60 pt-1.5">
        <div className="flex items-center gap-0.5">
          <IconButton label="Undo" onClick={onUndo} disabled={!canUndo}>
            <Undo2 className="h-4 w-4" />
          </IconButton>
          <IconButton label="Redo" onClick={onRedo} disabled={!canRedo}>
            <Redo2 className="h-4 w-4" />
          </IconButton>
          <IconButton label="Clear board" onClick={onClear}>
            <Trash2 className="h-4 w-4" />
          </IconButton>
          <span className="mx-1 h-5 w-px bg-border" aria-hidden="true" />
          <IconButton label="Zoom out" onClick={onZoomOut}>
            <ZoomOut className="h-4 w-4" />
          </IconButton>
          <button
            type="button"
            onClick={onResetZoom}
            className="h-8 rounded-lg px-1.5 text-[11px] font-semibold tabular-nums text-muted-foreground hover:bg-secondary/70 hover:text-foreground"
            title="Reset zoom to 100%"
            aria-label={`Reset zoom, currently ${Math.round(zoom * 100)} percent`}
          >
            {Math.round(zoom * 100)}%
          </button>
          <IconButton label="Zoom in" onClick={onZoomIn}>
            <ZoomIn className="h-4 w-4" />
          </IconButton>
          <IconButton label="Fit board to screen" onClick={onFit}>
            <RotateCcw className="h-4 w-4" />
          </IconButton>
        </div>

        <div className="flex items-center gap-1.5">
          <span
            className={cn(
              "inline-flex items-center gap-1 text-[10px] font-medium",
              savedState === "error" ? "text-destructive" : "text-muted-foreground",
            )}
            role="status"
            aria-live="polite"
          >
            {savedState === "saving" && <Loader2 className="h-3 w-3 animate-spin" />}
            {savedState === "saved" && <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />}
            {savedState === "error" && <span className="h-1.5 w-1.5 rounded-full bg-destructive" />}
            {savedState === "saving" ? "Saving" : savedState === "saved" ? "Saved" : savedState === "error" ? "Not saved" : "Local board"}
          </span>
          <IconButton label="Export as PNG" onClick={onExport}>
            <Download className="h-4 w-4" />
          </IconButton>
          <button
            type="button"
            onClick={onAskAI}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-gradient-to-r from-primary to-accent px-2.5 text-xs font-semibold text-primary-foreground shadow-sm transition-opacity hover:opacity-90 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:active:scale-100"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Ask Kito
          </button>
        </div>
      </div>
    </div>
  );
}
