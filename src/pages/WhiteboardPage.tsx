import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  Check,
  ChevronRight,
  Layers3,
  Loader2,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Mascot } from "@/components/companion/Mascot";
import { WhiteboardCanvas, type WhiteboardCanvasHandle } from "@/components/whiteboard/WhiteboardCanvas";
import { WhiteboardToolbar } from "@/components/whiteboard/WhiteboardToolbar";
import {
  WhiteboardAIPanel,
  type WhiteboardAIMessage,
} from "@/components/whiteboard/WhiteboardAIPanel";
import { useAuth } from "@/contexts/AuthContext";
import { useExamProgram } from "@/contexts/ExamProgramContext";
import { useIsMobile } from "@/hooks/use-mobile";
import { useUserStorage } from "@/hooks/useUserStorage";
import { streamChat } from "@/lib/ai-service";
import {
  buildCompanionSystemPrompt,
  getTimeOfDay,
  WHITEBOARD_TUTOR_PROMPT,
  type CompanionContext,
} from "@/lib/companion";
import {
  WHITEBOARD_MAX_STROKES,
  WHITEBOARD_VERSION,
  commitHistory,
  createBoard,
  createHistory,
  createStroke,
  createWhiteboardId,
  createWhiteboardStore,
  eraseStrokesAt,
  normalizeBoardTitle,
  parseStore,
  redoHistory,
  replaceBoardInStore,
  replacePresent,
  screenToWorld,
  serializeStore,
  undoHistory,
  type WhiteboardBackground,
  type WhiteboardDocument,
  type WhiteboardHistory,
  type WhiteboardStore,
  type WhiteboardStroke,
  type WhiteboardTool,
  type WhiteboardViewport,
} from "@/lib/whiteboard";
import { downloadDocumentSnapshot, renderDocumentSnapshot } from "@/lib/whiteboard-render";
import { cn } from "@/lib/utils";

const WHITEBOARD_STORAGE_VERSION = "whiteboard-v1";

function boardStorageKey(programId: string) {
  return `${WHITEBOARD_STORAGE_VERSION}:${programId}`;
}

function formatBoardTime(timestamp: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(new Date(timestamp));
  } catch {
    return "recently";
  }
}

/**
 * Turn a tutor reply into a readable canvas annotation. The canvas renders
 * plain text, so markdown and LaTeX control characters are stripped instead
 * of being shown as noise.
 */
function toBoardText(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^[-*]\s+/gm, "• ")
    .replace(/\*\*(.*?)\*\*/g, "$1")
    .replace(/__(.*?)__/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\$+/g, "")
    .replace(/\\[a-zA-Z]+/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, 600);
}

export default function WhiteboardPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { programId, isJambWorkspace } = useExamProgram();
  const { user } = useAuth();
  const isMobile = useIsMobile();

  const defaultStore = useMemo(() => createWhiteboardStore(), []);
  const storageOptions = useMemo(() => ({
    parse: parseStore,
    serialize: serializeStore,
    onWriteError: () => setSavedState("error"),
  }), []);
  const [store, setStore, { isReady }] = useUserStorage<WhiteboardStore>(
    boardStorageKey(programId),
    defaultStore,
    storageOptions,
  );

  const [history, setHistory] = useState<WhiteboardHistory | null>(null);
  const [tool, setTool] = useState<WhiteboardTool>("pen");
  const [color, setColor] = useState("#1f2937");
  const [width, setWidth] = useState(3);
  const [titleDraft, setTitleDraft] = useState("");
  const [savedState, setSavedState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [boardsOpen, setBoardsOpen] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);
  const [aiOpen, setAiOpen] = useState(false);

  const [aiMessages, setAiMessages] = useState<WhiteboardAIMessage[]>([]);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const canvasRef = useRef<WhiteboardCanvasHandle>(null);
  const activeBoardIdRef = useRef<string | null>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const aiMessagesRef = useRef<WhiteboardAIMessage[]>([]);
  const aiAbortRef = useRef<AbortController | null>(null);
  const aiGenerationRef = useRef(0);
  const assistantContentRef = useRef("");
  const storeRef = useRef(store);
  const latestBoardRef = useRef<{ boardId: string; document: WhiteboardDocument } | null>(null);
  const historyBoardIdRef = useRef<string | null>(null);
  const capWarnedRef = useRef(false);
  const eraserSnapshotRef = useRef(false);

  useEffect(() => {
    aiMessagesRef.current = aiMessages;
  }, [aiMessages]);

  useEffect(() => {
    storeRef.current = store;
  }, [store]);

  const flushLatestBoard = useCallback(() => {
    const latest = latestBoardRef.current;
    const userId = user?.id;
    if (!latest || !userId) return;
    try {
      const next = replaceBoardInStore(storeRef.current, latest.boardId, latest.document);
      localStorage.setItem(
        `u:${userId}:${boardStorageKey(programId)}`,
        serializeStore(next),
      );
    } catch {
      // Best-effort final write; the debounced save already reports failures.
    }
  }, [programId, user?.id]);

  useEffect(() => {
    const onPageHide = () => flushLatestBoard();
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flushLatestBoard();
    };
    window.addEventListener("pagehide", onPageHide);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      document.removeEventListener("visibilitychange", onVisibility);
      flushLatestBoard();
    };
  }, [flushLatestBoard]);

  // Leaving the board mid-answer must not keep a stream alive in the
  // background, and the mobile AI sheet must not linger when the layout
  // switches to the desktop side panel.
  useEffect(() => () => aiAbortRef.current?.abort(), []);
  useEffect(() => {
    if (!isMobile) setAiOpen(false);
  }, [isMobile]);

  const activeBoard = useMemo(() => {
    if (!store.boards.length) return null;
    return store.boards.find((board) => board.id === store.activeBoardId) ?? store.boards[0];
  }, [store.activeBoardId, store.boards]);

  // Always keep the newest document available for a last-chance flush when the
  // tab is hidden, the app is backgrounded or the page unmounts.
  useEffect(() => {
    if (activeBoard?.id && history && historyBoardIdRef.current === activeBoard.id) {
      latestBoardRef.current = { boardId: activeBoard.id, document: history.present };
    }
  }, [activeBoard?.id, history]);

  const doc = history?.present ?? null;

  const companionContext = useMemo<CompanionContext>(() => ({
    programId,
    page: "whiteboard",
    pathname: location.pathname,
    displayName:
      (user?.user_metadata?.display_name as string | undefined) ||
      (user?.user_metadata?.full_name as string | undefined) ||
      user?.email?.split("@")[0] ||
      null,
    timeOfDay: getTimeOfDay(),
  }), [location.pathname, programId, user]);

  // Hydrate the active board. A board switch replaces local history; document
  // saves do not, otherwise every autosave would stomp on the live draft.
  useEffect(() => {
    if (!isReady) return;
    if (store.boards.length === 0) {
      const board = createBoard();
      setStore({ version: WHITEBOARD_VERSION, boards: [board], activeBoardId: board.id });
      return;
    }
    const board = store.boards.find((item) => item.id === store.activeBoardId) ?? store.boards[0];
    if (!board) return;
    if (store.activeBoardId !== board.id) {
      setStore((previous) => ({ ...previous, activeBoardId: board.id }));
    }
    if (activeBoardIdRef.current === board.id) return;
    activeBoardIdRef.current = board.id;
    historyBoardIdRef.current = board.id;
    setHistory(createHistory(board.document));
    setTitleDraft(board.title);
    setSavedState("saved");
  }, [isReady, setStore, store.activeBoardId, store.boards]);

  // Debounced autosave. The canvas commits on pointer-up, so this is a handful
  // of writes per minute, not one per pointer move.
  useEffect(() => {
    if (!isReady || !activeBoard?.id || !history) return;
    const boardId = activeBoard.id;
    const document = history.present;
    setSavedState("saving");
    const timer = window.setTimeout(() => {
      setStore((previous) => replaceBoardInStore(previous, boardId, document));
      setSavedState("saved");
    }, 550);
    return () => window.clearTimeout(timer);
  }, [activeBoard?.id, history, isReady, setStore]);

  const saveCurrentBoard = useCallback(() => {
    if (!activeBoard || !history) return;
    setStore((previous) => replaceBoardInStore(previous, activeBoard.id, history.present));
  }, [activeBoard, history, setStore]);

  const commitStroke = useCallback((stroke: WhiteboardStroke) => {
    setHistory((previous) => {
      if (!previous) return previous;
      const strokes = [...previous.present.strokes, stroke];
      if (strokes.length > WHITEBOARD_MAX_STROKES) {
        // Keep the newest work and tell the student once, rather than letting
        // an ever-growing document hit the storage quota or the reload sanitiser.
        strokes.splice(0, strokes.length - WHITEBOARD_MAX_STROKES);
        if (!capWarnedRef.current) {
          capWarnedRef.current = true;
          queueMicrotask(() => {
            toast.info("This board keeps the newest strokes. Export it or start a new board to keep older work.");
          });
        }
      }
      const next: WhiteboardDocument = {
        ...previous.present,
        strokes,
      };
      return commitHistory(previous, next);
    });
  }, []);

  const eraseStart = useCallback(() => {
    // The undo entry is created on the first real erase so a tap on empty
    // space does not produce a no-op undo step.
    eraserSnapshotRef.current = false;
  }, []);

  const eraseAt = useCallback((point: { x: number; y: number }, radius: number) => {
    setHistory((previous) => {
      if (!previous) return previous;
      const strokes = eraseStrokesAt(previous.present.strokes, point, radius);
      if (strokes.length === previous.present.strokes.length) return previous;
      const present = { ...previous.present, strokes };
      if (!eraserSnapshotRef.current) {
        eraserSnapshotRef.current = true;
        return {
          past: [...previous.past, previous.present].slice(-60),
          present,
          future: [],
        };
      }
      return replacePresent(previous, present);
    });
  }, []);

  const changeViewport = useCallback((viewport: WhiteboardViewport) => {
    setHistory((previous) => (
      previous ? replacePresent(previous, { ...previous.present, viewport }) : previous
    ));
  }, []);

  const changeBackground = useCallback((background: WhiteboardBackground) => {
    const size = canvasRef.current?.getSize();
    setHistory((previous) => {
      if (!previous) return previous;
      // The axes and planner templates are anchored at world 0,0. On an empty
      // board, put that origin in the middle instead of leaving it at the
      // top-left corner where the student would only see a quarter of it.
      const viewport =
        (background === "axes" || background === "planner") &&
        previous.present.strokes.length === 0 &&
        size &&
        size.width > 0 &&
        size.height > 0
          ? { ...previous.present.viewport, x: size.width / 2, y: size.height / 2 }
          : previous.present.viewport;
      return commitHistory(previous, { ...previous.present, background, viewport });
    });
  }, []);

  const handleUndo = useCallback(() => {
    setHistory((previous) => (previous ? undoHistory(previous) : previous));
  }, []);

  const handleRedo = useCallback(() => {
    setHistory((previous) => (previous ? redoHistory(previous) : previous));
  }, []);

  const handleToolChange = useCallback((next: WhiteboardTool) => {
    setTool(next);
    if (next === "highlighter" && width < 8) setWidth(14);
    if (next === "pen" && width > 10) setWidth(3);
    if (next === "eraser" && width < 10) setWidth(14);
  }, [width]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && /input|textarea|select/i.test(target.tagName)) return;
      if (event.metaKey || event.ctrlKey) {
        if (event.key.toLowerCase() === "z") {
          event.preventDefault();
          if (event.shiftKey) handleRedo();
          else handleUndo();
        } else if (event.key.toLowerCase() === "y") {
          event.preventDefault();
          handleRedo();
        }
        return;
      }
      const key = event.key.toLowerCase();
      const shortcuts: Record<string, WhiteboardTool> = {
        p: "pen",
        h: "highlighter",
        e: "eraser",
        l: "line",
        r: "rectangle",
        o: "ellipse",
        a: "arrow",
        t: "text",
        v: "pan",
      };
      if (shortcuts[key]) {
        event.preventDefault();
        handleToolChange(shortcuts[key]);
      } else if (event.key === "Escape" && aiOpen) {
        setAiOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [aiOpen, handleRedo, handleToolChange, handleUndo]);

  const commitTitle = useCallback(() => {
    if (!activeBoard) return;
    const title = normalizeBoardTitle(titleDraft);
    setTitleDraft(title);
    setStore((previous) => ({
      ...previous,
      boards: previous.boards.map((board) => (
        board.id === activeBoard.id ? { ...board, title, updatedAt: Date.now() } : board
      )),
    }));
  }, [activeBoard, setStore, titleDraft]);

  const createNewBoard = useCallback(() => {
    saveCurrentBoard();
    const board = createBoard(`Whiteboard ${store.boards.length + 1}`);
    activeBoardIdRef.current = null;
    historyBoardIdRef.current = board.id;
    setStore((previous) => ({
      ...previous,
      boards: [board, ...previous.boards],
      activeBoardId: board.id,
    }));
    setHistory(createHistory(board.document));
    setTitleDraft(board.title);
    setBoardsOpen(false);
    setAiMessages([]);
    setAiError(null);
  }, [saveCurrentBoard, setStore, store.boards.length]);

  const selectBoard = useCallback((boardId: string) => {
    saveCurrentBoard();
    activeBoardIdRef.current = null;
    setStore((previous) => ({ ...previous, activeBoardId: boardId }));
    setBoardsOpen(false);
    setAiMessages([]);
    setAiError(null);
  }, [saveCurrentBoard, setStore]);

  const confirmDeleteBoard = useCallback(() => {
    if (!deleteTarget) return;
    const deletingActive = deleteTarget === activeBoard?.id;
    if (!deletingActive) saveCurrentBoard();
    setDeleteTarget(null);
    activeBoardIdRef.current = null;
    if (deletingActive) {
      historyBoardIdRef.current = null;
      latestBoardRef.current = null;
    }
    setStore((previous) => {
      const remaining = previous.boards.filter((board) => board.id !== deleteTarget);
      if (remaining.length === 0) {
        const board = createBoard();
        return { version: WHITEBOARD_VERSION, boards: [board], activeBoardId: board.id };
      }
      return {
        ...previous,
        boards: remaining,
        activeBoardId: previous.activeBoardId === deleteTarget ? remaining[0].id : previous.activeBoardId,
      };
    });
    setAiMessages([]);
    setAiError(null);
  }, [activeBoard?.id, deleteTarget, saveCurrentBoard, setStore]);

  const clearBoard = useCallback(() => {
    setHistory((previous) => (
      previous ? commitHistory(previous, { ...previous.present, strokes: [] }) : previous
    ));
    setClearOpen(false);
    toast.success("Board cleared");
  }, []);

  const exportBoard = useCallback(() => {
    if (!doc) return;
    downloadDocumentSnapshot(doc, `${normalizeBoardTitle(titleDraft)}.png`);
    toast.success("Board exported as a PNG");
  }, [doc, titleDraft]);

  const openAssistant = useCallback(() => {
    if (isMobile) {
      setAiOpen(true);
      return;
    }
    document.getElementById("whiteboard-ai-panel")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [isMobile]);

  const sendToAI = useCallback((text: string, includeSnapshot: boolean) => {
    if (!doc) return;
    if (aiLoading) return;
    const cleaned = text.trim();
    if (!cleaned) return;

    const userMessage: WhiteboardAIMessage = {
      id: createWhiteboardId("ai"),
      role: "user",
      content: cleaned,
    };

    let attachment: { base64: string; mimeType: string; name: string } | null = null;
    if (includeSnapshot && doc.strokes.length > 0) {
      const dataUrl = renderDocumentSnapshot(doc, {
        maxWidth: 1200,
        maxHeight: 900,
        format: "image/jpeg",
        quality: 0.72,
      });
      const base64 = dataUrl?.split(",")[1];
      if (base64) {
        attachment = { base64, mimeType: "image/jpeg", name: "whiteboard-snapshot.jpg" };
        userMessage.attachmentName = "Board snapshot";
      }
    }

    const historyForRequest = [...aiMessagesRef.current, userMessage];
    const assistantId = createWhiteboardId("ai");
    assistantContentRef.current = "";
    aiAbortRef.current?.abort();
    const controller = new AbortController();
    aiAbortRef.current = controller;
    const generation = ++aiGenerationRef.current;
    const isCurrent = () => aiGenerationRef.current === generation;

    setAiError(null);
    setAiLoading(true);
    setAiMessages([...historyForRequest, { id: assistantId, role: "assistant", content: "" }]);

    const outbound = historyForRequest.map((message) => ({
      role: message.role,
      content: message.content,
      ...(message.id === userMessage.id && attachment ? { attachment } : {}),
    }));

    void streamChat(
      buildCompanionSystemPrompt(WHITEBOARD_TUTOR_PROMPT, companionContext),
      outbound,
      {
        onDelta: (delta) => {
          if (!isCurrent()) return;
          assistantContentRef.current += delta;
          setAiMessages((previous) => previous.map((message) => (
            message.id === assistantId
              ? { ...message, content: assistantContentRef.current }
              : message
          )));
        },
        onDone: () => {
          if (!isCurrent()) return;
          setAiLoading(false);
          aiAbortRef.current = null;
          if (!assistantContentRef.current.trim()) {
            setAiMessages((previous) => previous.filter((message) => message.id !== assistantId));
            setAiError(
              attachment
                ? "I didn’t get a reply that time. Try again, or send a clearer snapshot with a short note about what you tried."
                : "I didn’t get a reply that time. Try again, or rephrase your question.",
            );
          }
        },
        onError: (error) => {
          if (!isCurrent()) return;
          setAiLoading(false);
          aiAbortRef.current = null;
          setAiMessages((previous) => previous.filter((message) => message.id !== assistantId));
          setAiError(error);
        },
      },
      undefined,
      undefined,
      controller.signal,
      cleaned,
      programId,
    );
  }, [aiLoading, companionContext, doc, programId]);

  const stopAI = useCallback(() => {
    aiGenerationRef.current += 1;
    aiAbortRef.current?.abort();
    aiAbortRef.current = null;
    setAiLoading(false);
  }, []);

  const clearAI = useCallback(() => {
    aiGenerationRef.current += 1;
    aiAbortRef.current?.abort();
    aiAbortRef.current = null;
    setAiLoading(false);
    setAiMessages([]);
    setAiError(null);
  }, []);

  const insertTextToBoard = useCallback((text: string) => {
    if (!history) return;
    const cleaned = toBoardText(text);
    if (!cleaned) return;
    const size = canvasRef.current?.getSize() ?? { width: 420, height: 320 };
    const world = screenToWorld(
      { x: Math.max(24, size.width / 2 - 120), y: Math.max(24, size.height / 2) },
      history.present.viewport,
    );
    const stroke = createStroke("text", "#0f766e", 4, [world], cleaned);
    setHistory((previous) => (
      previous
        ? commitHistory(previous, {
            ...previous.present,
            strokes: [...previous.present.strokes, stroke],
          })
        : previous
    ));
    toast.success("Added to the board");
    if (isMobile) setAiOpen(false);
  }, [history, isMobile]);

  if (!isReady || !history || !activeBoard) {
    return (
      <div className="flex min-h-[70vh] flex-col items-center justify-center gap-3 bg-background px-4 text-center">
        <Mascot state="thinking" size={64} />
        <p className="text-sm font-semibold">Restoring your whiteboard…</p>
        <p className="max-w-xs text-xs text-muted-foreground">
          Your strokes are saved on this device, so you can pick up where you left off.
        </p>
      </div>
    );
  }

  const aiPanel = (
    <WhiteboardAIPanel
      messages={aiMessages}
      isLoading={aiLoading}
      error={aiError}
      onSend={sendToAI}
      onStop={stopAI}
      onRetry={() => setAiError(null)}
      onInsertText={insertTextToBoard}
      onClear={clearAI}
      onClose={isMobile ? () => setAiOpen(false) : undefined}
      className="h-full w-full"
    />
  );

  return (
    <div className="min-h-[100dvh] bg-background">
      <div className="mx-auto w-full max-w-7xl px-3 pb-24 pt-3 sm:px-4">
        <header className="mb-3 flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => navigate(isJambWorkspace ? "/jamb" : "/")}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border/70 bg-card/70 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            aria-label="Back to home"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>

          <Mascot state={aiLoading ? "thinking" : "idle"} size={40} className="hidden sm:inline-flex" />

          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-primary">
              {programId === "jamb" ? "JAMB study workspace" : "JUPEB study workspace"}
            </p>
            <div className="flex items-center gap-1.5">
              <input
                ref={titleInputRef}
                value={titleDraft}
                onChange={(event) => setTitleDraft(event.target.value)}
                onBlur={commitTitle}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    titleInputRef.current?.blur();
                  }
                }}
                maxLength={80}
                aria-label="Whiteboard title"
                className="min-w-0 max-w-full flex-1 truncate rounded-md bg-transparent text-lg font-bold tracking-tight outline-none focus-visible:ring-2 focus-visible:ring-primary/40 sm:text-xl"
              />
              <Pencil className="h-3.5 w-3.5 shrink-0 text-muted-foreground/70" aria-hidden="true" />
            </div>
            <p className="truncate text-[11px] text-muted-foreground">
              Sketch it, annotate it, then ask Kito to check your reasoning.
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setBoardsOpen(true)}
              className="h-9 gap-1.5 rounded-lg px-2.5 text-xs"
            >
              <Layers3 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Boards</span>
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={createNewBoard}
              className="h-9 gap-1.5 rounded-lg bg-gradient-to-r from-primary to-accent px-2.5 text-xs text-primary-foreground"
            >
              <Plus className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">New</span>
            </Button>
          </div>
        </header>

        <div className="grid min-h-0 gap-3 md:grid-cols-[minmax(0,1fr)_340px] lg:grid-cols-[minmax(0,1fr)_360px]">
          <section className="flex min-h-0 flex-col gap-2" aria-label="Whiteboard workspace">
            <WhiteboardToolbar
              tool={tool}
              onToolChange={handleToolChange}
              color={color}
              onColorChange={setColor}
              width={width}
              onWidthChange={setWidth}
              background={doc.background}
              onBackgroundChange={changeBackground}
              canUndo={history.past.length > 0}
              canRedo={history.future.length > 0}
              onUndo={handleUndo}
              onRedo={handleRedo}
              onClear={() => setClearOpen(true)}
              onExport={exportBoard}
              onFit={() => canvasRef.current?.fitToContent()}
              onZoomIn={() => canvasRef.current?.zoomIn()}
              onZoomOut={() => canvasRef.current?.zoomOut()}
              onResetZoom={() => canvasRef.current?.resetZoom()}
              zoom={doc.viewport.zoom}
              savedState={savedState}
              onAskAI={openAssistant}
            />

            <div className="relative h-[calc(100dvh-19rem)] min-h-[320px] max-h-[720px] overflow-hidden rounded-2xl">
              <WhiteboardCanvas
                ref={canvasRef}
                boardId={activeBoard.id}
                document={doc}
                tool={tool}
                color={color}
                width={width}
                onCommitStroke={commitStroke}
                onEraseStart={eraseStart}
                onEraseAt={eraseAt}
                onViewportChange={changeViewport}
              />
            </div>

            <div className="flex items-center justify-between gap-2 px-0.5 text-[11px] text-muted-foreground">
              <p className="min-w-0 truncate">
                <span className="font-medium text-foreground">Tip:</span> two-finger drag to move, pinch to zoom.
              </p>
              <button
                type="button"
                onClick={openAssistant}
                className="inline-flex shrink-0 items-center gap-1 rounded-full border border-primary/25 bg-primary/5 px-2.5 py-1 font-semibold text-primary hover:bg-primary/10 md:hidden"
              >
                <Sparkles className="h-3 w-3" />
                Ask Kito
              </button>
            </div>
          </section>

          {!isMobile && (
            <div id="whiteboard-ai-panel" className="min-h-0">
              <div className="h-[calc(100dvh-13.5rem)] max-h-[760px] min-h-[420px]">
                {aiPanel}
              </div>
            </div>
          )}
        </div>
      </div>

      <Sheet open={boardsOpen} onOpenChange={setBoardsOpen}>
        <SheetContent side="right" className="flex w-[min(92vw,400px)] flex-col gap-0 p-0">
          <SheetHeader className="border-b border-border/60 px-4 pb-3 pt-5 text-left">
            <SheetTitle className="flex items-center gap-2 text-base">
              <Layers3 className="h-4 w-4 text-primary" />
              Your boards
            </SheetTitle>
            <SheetDescription>
              Each board is saved on this device for this workspace.
            </SheetDescription>
          </SheetHeader>
          <div className="flex-1 overflow-y-auto p-3">
            <button
              type="button"
              onClick={createNewBoard}
              className="mb-2 flex w-full items-center gap-2 rounded-xl border border-dashed border-primary/35 bg-primary/[0.04] px-3 py-2.5 text-left text-xs font-semibold text-primary transition-colors hover:bg-primary/[0.08]"
            >
              <Plus className="h-4 w-4" />
              New board
            </button>
            <div className="space-y-1.5">
              {store.boards.map((board) => {
                const isActive = board.id === activeBoard.id;
                return (
                  <div
                    key={board.id}
                    className={cn(
                      "group flex items-center gap-2 rounded-xl border px-2.5 py-2 transition-colors",
                      isActive
                        ? "border-primary/30 bg-primary/[0.06]"
                        : "border-border/60 bg-background/50 hover:border-primary/20",
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => selectBoard(board.id)}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    >
                      <span className={cn(
                        "flex h-7 w-7 shrink-0 items-center justify-center rounded-lg",
                        isActive ? "bg-primary/15 text-primary" : "bg-secondary text-muted-foreground",
                      )}>
                        {isActive ? <Check className="h-3.5 w-3.5" /> : <Layers3 className="h-3.5 w-3.5" />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-semibold">{board.title}</span>
                        <span className="block text-[10px] text-muted-foreground">
                          {board.strokeCount} {board.strokeCount === 1 ? "stroke" : "strokes"} · {formatBoardTime(board.updatedAt)}
                        </span>
                      </span>
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(board.id)}
                      className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-70 hover:bg-destructive/10 hover:text-destructive group-hover:opacity-100"
                      aria-label={`Delete ${board.title}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </SheetContent>
      </Sheet>

      <Sheet open={aiOpen} onOpenChange={setAiOpen}>
        <SheetContent side="bottom" className="h-[88dvh] gap-0 p-0 md:hidden" hideClose>
          <SheetHeader className="sr-only">
            <SheetTitle>Kito whiteboard assistant</SheetTitle>
            <SheetDescription>Ask Kito to review your whiteboard working.</SheetDescription>
          </SheetHeader>
          {aiPanel}
        </SheetContent>
      </Sheet>

      <AlertDialog open={clearOpen} onOpenChange={setClearOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Clear this board?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes every stroke on “{normalizeBoardTitle(titleDraft)}”. You can undo it once with the undo button.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep board</AlertDialogCancel>
            <AlertDialogAction onClick={clearBoard} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              Clear board
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={deleteTarget !== null} onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this board?</AlertDialogTitle>
            <AlertDialogDescription>
              The board and its strokes will be removed from this device. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep board</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDeleteBoard} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              Delete board
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
