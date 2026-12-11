import { BOARD_HEADING_COLORS, type BoardObject } from "@/lib/whiteboard-tutor";
import { BoardRichText } from "./BoardRichText";
import { BoardVisual } from "./BoardVisual";

const ACCENT_CLASS: Record<string, string> = {
  blue: "border-[#0066d6]/45 bg-[#0066d6]/[0.06]",
  coral: "border-[#d94332]/45 bg-[#d94332]/[0.06]",
  peach: "border-[#c85a00]/45 bg-[#c85a00]/[0.06]",
  lavender: "border-[#7137c8]/45 bg-[#7137c8]/[0.06]",
  mint: "border-[#008f5a]/45 bg-[#008f5a]/[0.06]",
  gold: "border-[#9a6700]/45 bg-[#9a6700]/[0.06]",
  rose: "border-[#c0266b]/45 bg-[#c0266b]/[0.06]",
};

export function BoardObjects({ objects, compact = false }: { objects: BoardObject[]; compact?: boolean }) {
  if (!objects.length) return null;
  return (
    <div className="mt-1.5 space-y-1.5">
      {objects.map((object, index) => {
        if (object.kind === "divider") {
          return <hr key={`divider-${index}`} className="border-border/60" />;
        }
        if (object.kind === "visual") {
          return <BoardVisual key={`visual-${index}`} visual={object.visual} compact={compact} />;
        }
        if (object.kind === "callout") {
          const tone = object.tone ?? "blue";
          return (
            <div
              key={`callout-${index}`}
              className={`rounded-lg border px-2 py-1.5 ${ACCENT_CLASS[tone] ?? ACCENT_CLASS.blue}`}
            >
              {object.title && (
                <p
                  className="text-[9px] font-semibold uppercase tracking-[0.12em]"
                  style={{ color: BOARD_HEADING_COLORS[tone] }}
                >
                  {object.title}
                </p>
              )}
              <BoardRichText content={object.text} compact={compact} />
            </div>
          );
        }
        return (
          <div
            key={`text-${index}`}
            className="border-l-2 pl-2"
            style={{ borderColor: object.accent ? BOARD_HEADING_COLORS[object.accent] : "hsl(var(--border))" }}
          >
            <BoardRichText content={object.text} compact={compact} />
          </div>
        );
      })}
    </div>
  );
}
