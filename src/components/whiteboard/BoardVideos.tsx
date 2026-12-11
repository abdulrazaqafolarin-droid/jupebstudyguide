import { Play, Video } from "lucide-react";
import { cn } from "@/lib/utils";
import type { BoardVideoRecommendation } from "@/lib/whiteboard-tutor";

interface BoardVideosProps {
  videos: BoardVideoRecommendation[];
  compact?: boolean;
}

/**
 * "Related videos" strip. Preview cards are data, not lesson audio: tapping
 * one opens the external player in a new tab and never interrupts the tutor.
 */
export function BoardVideos({ videos, compact = false }: BoardVideosProps) {
  if (!videos.length) return null;
  return (
    <section className="mt-2 rounded-xl border border-border/55 bg-background/45 p-2" aria-label="Related videos">
      <p className="mb-1.5 flex items-center gap-1 text-[8.5px] font-semibold uppercase tracking-[0.15em] text-muted-foreground">
        <Video className="h-3 w-3" aria-hidden="true" />
        Related videos
      </p>
      <div className="grid gap-1.5 sm:grid-cols-2">
        {videos.map((video, index) => (
          <a
            key={`${video.url}-${index}`}
            href={video.url}
            target="_blank"
            rel="noreferrer noopener"
            className={cn(
              "group flex min-w-0 items-center gap-2 rounded-lg border border-border/50 bg-card/65 p-1.5 transition-colors hover:border-primary/30 hover:bg-primary/[0.05]",
              compact && "p-1",
            )}
            aria-label={`Play related video: ${video.title}${video.duration ? `, ${video.duration}` : ""}`}
          >
            <span className="relative grid h-9 w-12 shrink-0 place-items-center overflow-hidden rounded-md bg-secondary">
              {video.poster ? (
                <img src={video.poster} alt="" loading="lazy" className="h-full w-full object-cover" />
              ) : (
                <Video className="h-4 w-4 text-muted-foreground/70" aria-hidden="true" />
              )}
              <span className="absolute inset-0 grid place-items-center bg-black/25 opacity-0 transition-opacity group-hover:opacity-100">
                <Play className="h-3.5 w-3.5 fill-white text-white" aria-hidden="true" />
              </span>
            </span>
            <span className="min-w-0 flex-1">
              <span className="line-clamp-2 text-[10.5px] font-medium leading-snug">{video.title}</span>
              {video.duration && (
                <span className="mt-0.5 block text-[9px] tabular-nums text-muted-foreground">
                  {video.duration}
                </span>
              )}
            </span>
          </a>
        ))}
      </div>
    </section>
  );
}
