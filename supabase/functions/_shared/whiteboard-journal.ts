/**
 * Whiteboard turn-journal primitives shared by chat-proxy and its tests.
 *
 * The server tees the provider stream into a journal branch so a complete
 * reply can still be recovered after the student's connection drops. The
 * accumulator below is deliberately small, defensive and free of runtime
 * imports so it can be checked with plain Deno.
 */

export type WhiteboardJournalStatus = "pending" | "complete" | "failed" | "incomplete";

export interface WhiteboardTurnJournalMeta {
  sessionId: string;
  turnId: string;
  userMessageId: string;
  assistantMessageId: string;
  sessionTitle?: string;
  sessionSubject?: string;
  sessionMode?: "live" | "notes";
}

export interface JournalTurnResult {
  status: WhiteboardJournalStatus;
  rawReply: string;
  error: string | null;
  done: boolean;
  truncated: boolean;
}

export const MAX_JOURNAL_USER_PROMPT_CHARS = 20_000;
export const MAX_JOURNAL_REPLY_CHARS = 64_000;
export const MAX_JOURNAL_ERROR_CHARS = 1_000;

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9:_-]*$/;

function cleanId(value: unknown, max = 96): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max || !ID_PATTERN.test(trimmed)) return null;
  return trimmed;
}

function stripControlChars(value: string): string {
  let out = "";
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    out += code <= 0x1f || code === 0x7f ? " " : char;
  }
  return out;
}

function cleanOptionalText(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const clean = stripControlChars(value)
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
  return clean || undefined;
}

/**
 * Validate optional journal metadata from the client. Invalid metadata is
 * ignored (never trusted for ownership) so a malformed optional side-channel
 * cannot break an otherwise valid chat turn.
 */
export function parseWhiteboardTurnJournalMeta(raw: unknown): WhiteboardTurnJournalMeta | null {
  if (!raw || typeof raw !== "object") return null;
  const source = raw as Record<string, unknown>;
  const sessionId = cleanId(source.sessionId);
  const turnId = cleanId(source.turnId);
  const userMessageId = cleanId(source.userMessageId);
  const assistantMessageId = cleanId(source.assistantMessageId);
  if (!sessionId || !turnId || !userMessageId || !assistantMessageId) return null;
  if (new Set([userMessageId, assistantMessageId]).size !== 2) return null;
  const subject = cleanOptionalText(source.sessionSubject, 80);
  const mode =
    source.sessionMode === "live" || source.sessionMode === "notes"
      ? source.sessionMode
      : undefined;
  return {
    sessionId,
    turnId,
    userMessageId,
    assistantMessageId,
    sessionTitle: cleanOptionalText(source.sessionTitle, 120),
    sessionSubject: subject,
    sessionMode: mode,
  };
}

/** Accumulates OpenAI-style provider SSE chunks into a bounded raw reply. */
export class WhiteboardJournalAccumulator {
  private buffer = "";
  private reply = "";
  private error: string | null = null;
  private done = false;
  private truncated = false;

  push(chunk: string): void {
    if (typeof chunk !== "string" || !chunk) return;
    this.buffer += chunk;
    let newline = this.buffer.indexOf("\n");
    while (newline >= 0) {
      const line = this.buffer.slice(0, newline);
      this.buffer = this.buffer.slice(newline + 1);
      this.consumeLine(line);
      newline = this.buffer.indexOf("\n");
    }
  }

  flush(): void {
    if (!this.buffer) return;
    const line = this.buffer;
    this.buffer = "";
    this.consumeLine(line);
  }

  markTransportError(message: string): void {
    if (!this.error) {
      this.error = cleanOptionalText(message, MAX_JOURNAL_ERROR_CHARS) ?? "Stream interrupted";
    }
  }

  result(): JournalTurnResult {
    let status: WhiteboardJournalStatus;
    let error = this.error;
    if (this.error) {
      status = "failed";
    } else if (this.done && this.reply.trim() && !this.truncated) {
      status = "complete";
    } else if (this.done && !this.reply.trim() && !this.truncated) {
      status = "failed";
      error = "Empty reply";
    } else if (this.done && this.truncated) {
      status = "incomplete";
      error = "Reply exceeded journal limit";
    } else {
      status = "incomplete";
      error = "Stream ended before completion";
    }
    return {
      status,
      rawReply: this.reply,
      error: error ? error.slice(0, MAX_JOURNAL_ERROR_CHARS) : null,
      done: this.done,
      truncated: this.truncated,
    };
  }

  private consumeLine(rawLine: string): void {
    const line = rawLine.trim();
    if (!line.startsWith("data:")) return;
    const data = line.slice(5).trim();
    if (!data) return;
    if (data === "[DONE]") {
      this.done = true;
      return;
    }
    if (this.done) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(data);
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== "object") return;
    const event = parsed as {
      error?: unknown;
      choices?: Array<{ delta?: { content?: unknown } }>;
    };
    if (typeof event.error === "string" && event.error.trim()) {
      if (!this.error) this.error = event.error.trim().slice(0, MAX_JOURNAL_ERROR_CHARS);
      return;
    }
    const content = event.choices?.[0]?.delta?.content;
    if (typeof content === "string" && content) this.append(content);
  }

  private append(text: string): void {
    if (this.truncated) return;
    const remaining = MAX_JOURNAL_REPLY_CHARS - this.reply.length;
    if (text.length > remaining) {
      if (remaining > 0) this.reply += text.slice(0, remaining);
      this.truncated = true;
      return;
    }
    this.reply += text;
  }
}
