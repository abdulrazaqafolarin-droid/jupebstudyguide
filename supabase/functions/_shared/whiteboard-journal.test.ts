import { assert, assertEquals } from "jsr:@std/assert@1";
import {
  MAX_JOURNAL_ERROR_CHARS,
  MAX_JOURNAL_REPLY_CHARS,
  parseWhiteboardTurnJournalMeta,
  WhiteboardJournalAccumulator,
} from "./whiteboard-journal.ts";

Deno.test("whiteboard journal metadata validates ids and ignores malformed optional metadata", () => {
  const meta = parseWhiteboardTurnJournalMeta({
    sessionId: "wb-123",
    turnId: "turn-msg-456",
    userMessageId: "msg-user-1",
    assistantMessageId: "msg-assistant-2",
    sessionTitle: "  Physics\nlesson  ",
    sessionSubject: "physics",
    sessionMode: "live",
  });
  assert(meta);
  assertEquals(meta?.sessionId, "wb-123");
  assertEquals(meta?.sessionTitle, "Physics lesson");
  assertEquals(meta?.sessionMode, "live");

  assertEquals(parseWhiteboardTurnJournalMeta(undefined), null);
  assertEquals(parseWhiteboardTurnJournalMeta({ sessionId: "wb-1" }), null);
  assertEquals(
    parseWhiteboardTurnJournalMeta({
      sessionId: "wb-1",
      turnId: "turn-1",
      userMessageId: "same-id",
      assistantMessageId: "same-id",
    }),
    null,
    "the user and assistant ids must be distinct",
  );
  assertEquals(
    parseWhiteboardTurnJournalMeta({
      sessionId: "wb-1",
      turnId: "bad id with spaces",
      userMessageId: "msg-1",
      assistantMessageId: "msg-2",
    }),
    null,
  );
});

Deno.test("whiteboard journal accumulator reconstructs a complete reply across chunks", () => {
  const accumulator = new WhiteboardJournalAccumulator();
  const raw =
    '<board>{"title":"Forces","steps":[]}</board>' +
    "<lesson>The net force equals mass times acceleration.</lesson>";
  const event1 = `data: ${JSON.stringify({ choices: [{ delta: { content: raw.slice(0, 22) } }] })}\n\n`;
  const event2 = `data: ${JSON.stringify({ choices: [{ delta: { content: raw.slice(22) } }] })}\n\n`;
  accumulator.push("data: {\"type\":\"question-references\",\"references\":[]}\n\n");
  accumulator.push(event1.slice(0, 12));
  accumulator.push(event1.slice(12) + event2.slice(0, 8));
  accumulator.push(event2.slice(8) + "data: [DONE]\n");
  accumulator.flush();
  const result = accumulator.result();
  assertEquals(result.status, "complete");
  assertEquals(result.rawReply, raw);
  assertEquals(result.done, true);
  assertEquals(result.error, null);
});

Deno.test("whiteboard journal accumulator marks error events and empty streams failed", () => {
  const errored = new WhiteboardJournalAccumulator();
  errored.push(`data: ${JSON.stringify({ error: "provider failure" })}\n\n`);
  errored.push("data: [DONE]\n\n");
  const errorResult = errored.result();
  assertEquals(errorResult.status, "failed");
  assertEquals(errorResult.error?.includes("provider failure"), true);
  assert((errorResult.error?.length ?? 0) <= MAX_JOURNAL_ERROR_CHARS);

  const empty = new WhiteboardJournalAccumulator();
  empty.push("data: [DONE]\n\n");
  assertEquals(empty.result().status, "failed");
  assertEquals(empty.result().error, "Empty reply");

  const transport = new WhiteboardJournalAccumulator();
  transport.push(`data: ${JSON.stringify({ choices: [{ delta: { content: "partial" } }] })}\n\n`);
  transport.markTransportError("network reset");
  assertEquals(transport.result().status, "failed");
  assertEquals(transport.result().rawReply, "partial");
});

Deno.test("whiteboard journal accumulator marks interrupted streams incomplete and caps raw reply", () => {
  const interrupted = new WhiteboardJournalAccumulator();
  interrupted.push(`data: ${JSON.stringify({ choices: [{ delta: { content: "not finished" } }] })}\n\n`);
  assertEquals(interrupted.result().status, "incomplete");
  assertEquals(interrupted.result().done, false);

  const huge = new WhiteboardJournalAccumulator();
  const chunk = "x".repeat(1000);
  for (let i = 0; i < Math.ceil((MAX_JOURNAL_REPLY_CHARS + 1500) / 1000); i += 1) {
    huge.push(`data: ${JSON.stringify({ choices: [{ delta: { content: chunk } }] })}\n\n`);
  }
  huge.push("data: [DONE]\n\n");
  const hugeResult = huge.result();
  assertEquals(hugeResult.truncated, true);
  assertEquals(hugeResult.status, "incomplete");
  assertEquals(hugeResult.rawReply.length, MAX_JOURNAL_REPLY_CHARS);
});
