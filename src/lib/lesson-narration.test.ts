import { afterEach, describe, expect, it, vi } from "vitest";
import {
  boardNarrationUnitForToken,
  boardNarrationUnits,
  boardNarrationUnitsForBody,
  buildBoardTranscript,
  buildStepNarration,
  buildStepNarrationPlan,
  captionTextFromNarration,
  extractCallSpeechSentences,
  flattenBoardNarrationUnits,
  highlightStepNarration,
  MAX_NARRATION_SPEECH_CHUNK_CHARS,
  narrationTextFromLesson,
  narrationWordIndex,
  narrationWordTokens,
  speakableMath,
  splitNarrationSpeechChunks,
  spokenTranscriptFromLesson,
  stepTranscriptText,
  stripBoardNarrationMarkers,
  synthesizeNarrationAudio,
  synthesizeNarrationWithRetry,
} from "./lesson-narration";
import { parseBoardMarkdown } from "./board-markdown";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { getSession: mocks.getSession } },
}));

function jsonErrorResponse(status: number, body: string): Response {
  return new Response(body, {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("lesson narration helpers", () => {
  it("splits long speech into bounded sentence-aware chunks without losing words", () => {
    const sentence = "Velocity is displacement divided by time and its SI unit is metres per second.";
    const text = Array.from({ length: 8 }, (_, index) => `${index + 1}. ${sentence}`).join(" ");
    const chunks = splitNarrationSpeechChunks(text, 180);

    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((chunk) => chunk.length <= 180)).toBe(true);
    expect(chunks.join(" ")).toBe(text);
    // Decimals stay intact instead of becoming accidental sentence breaks.
    const decimal = "The acceleration is 2.5 metres per second squared. ".repeat(6).trim();
    const decimalChunks = splitNarrationSpeechChunks(decimal, 120);
    expect(decimalChunks.every((chunk) => chunk.length <= 120)).toBe(true);
    expect(decimalChunks.join(" ")).toBe(decimal);
    expect(decimalChunks.every((chunk) => !/2\.$/.test(chunk))).toBe(true);
  });

  it("hard-splits an unbroken long token and uses a bounded default", () => {
    const chunks = splitNarrationSpeechChunks("a".repeat(900));
    expect(chunks.every((chunk) => chunk.length <= MAX_NARRATION_SPEECH_CHUNK_CHARS)).toBe(true);
    expect(chunks.join("")).toBe("a".repeat(900));
    expect(splitNarrationSpeechChunks("   ")).toEqual([]);
  });

  it("streams call sentences from stable prefixes without breaking decimals or ellipses", () => {
    let full = "";
    let cursor = 0;
    const spoken: string[] = [];
    for (const delta of [
      "Voltage is ",
      "electric potential. ",
      "It is measured ",
      "in volts! ",
      "Resistance ",
    ]) {
      full += delta;
      const batch = extractCallSpeechSentences(full, cursor, {
        first: spoken.length === 0,
      });
      cursor = batch.cursor;
      spoken.push(...batch.sentences);
    }
    expect(spoken).toEqual([
      "Voltage is electric potential.",
      "It is measured in volts!",
    ]);

    full += "limits current. The acceleration is 3.14 m/s. Wait...";
    const tail = extractCallSpeechSentences(full, cursor, { flush: true });
    expect(tail.cursor).toBe(full.length);
    expect(tail.sentences).toEqual([
      "Resistance limits current.",
      "The acceleration is 3.14 m/s.",
      "Wait...",
    ]);
  });

  it("waits for substance before turning a tiny first acknowledgement into speech", () => {
    const tiny = extractCallSpeechSentences("Yes. ", 0, { first: true });
    expect(tiny.sentences).toEqual([]);
    expect(tiny.cursor).toBe(0);
    const combined = extractCallSpeechSentences("Yes. Here is why. Next part.", 0, {
      first: true,
    });
    expect(combined.sentences).toEqual(["Yes. Here is why."]);
    expect(combined.cursor).toBe("Yes. Here is why. ".length);
    const finalFlush = extractCallSpeechSentences("Yes. Here is why.", 0, {
      first: true,
      flush: true,
    });
    expect(finalFlush.sentences).toEqual(["Yes. Here is why."]);
    const newline = extractCallSpeechSentences("First line without stop\nSecond line.", 0);
    expect(newline.sentences).toEqual(["First line without stop"]);
  });

  it("builds an excited opener for the first step", () => {
    const text = buildStepNarration(
      { kind: "concept", label: "The idea", body: "Keep velocity constant." },
      0,
      3,
    );
    expect(text.startsWith("Let's begin. [excited] The idea.")).toBe(true);
    expect(text).toContain("Keep velocity constant.");
  });

  it("builds a plain closer for the final step", () => {
    const text = buildStepNarration(
      { kind: "answer", label: "Answer", body: "v = 12 m/s" },
      2,
      3,
    );
    expect(text.startsWith("And that's the lesson.")).toBe(true);
  });

  it("builds the live transcript word-for-word from the spoken step script", () => {
    const steps = [
      { kind: "concept" as const, label: "Idea", body: "Horizontal speed stays fixed." },
      {
        kind: "answer" as const,
        label: "Answer",
        body: "Range is 20 m.",
        speak: "Range depends on horizontal speed. Can you say why?",
      },
    ];
    const first = stepTranscriptText(steps[0], 0, 2);
    const second = stepTranscriptText(steps[1], 1, 2);
    expect(first).toBe("Let's begin. Idea. Horizontal speed stays fixed.");
    expect(first).not.toContain("[excited]");
    expect(second).toContain(
      "Answer. Range depends on horizontal speed. Range is 20 m. Can you say why?",
    );
    expect(second.indexOf("Range depends on horizontal speed.")).toBeLessThan(
      second.indexOf("Range is 20 m."),
    );
    expect(second.indexOf("Range is 20 m.")).toBeLessThan(second.indexOf("Can you say why?"));
    expect(second).not.toContain("And that's the lesson.");
    expect(buildBoardTranscript(steps, 0, 2)).toBe(`${first}\n\n${second}`);
    // Appended live steps only write the new step into the transcript.
    expect(buildBoardTranscript(steps, 1, 2)).toBe(second);
    expect(spokenTranscriptFromLesson("**Bold** and $\\frac{1}{2}at^2$.")).toContain(
      "Bold and 1 over 2",
    );
  });

  it("maps playback progress to a word with punctuation and long words taking longer", () => {
    const words = narrationWordTokens("Quick check: gravity pulls down.");
    expect(words.map((word) => word.text)).toEqual(["Quick", "check:", "gravity", "pulls", "down."]);
    expect(words[0].start).toBe(0);
    expect(words[words.length - 1].end).toBe(1);
    for (let index = 1; index < words.length; index += 1) {
      expect(words[index].start).toBeCloseTo(words[index - 1].end, 6);
    }
    // "down." gets a sentence pause bonus so it lasts longer than "pulls".
    expect(words[4].end - words[4].start).toBeGreaterThan(words[3].end - words[3].start);
    expect(narrationWordIndex(words, 0)).toBe(0);
    expect(narrationWordIndex(words, 1)).toBe(4);
    expect(narrationWordIndex(words, 0.5)).toBeGreaterThan(0);
    expect(narrationWordIndex(words, 0.5)).toBeLessThan(4);
    expect(narrationWordIndex([], 0.5)).toBe(-1);
  });

  it("strips delivery directions from visible captions only", () => {
    expect(captionTextFromNarration("Let's begin. [excited] The idea.")).toBe(
      "Let's begin. The idea.",
    );
    expect(captionTextFromNarration("[slow whisper] Watch closely.")).toBe(
      "Watch closely.",
    );
    expect(captionTextFromNarration("Solve for [x] here.")).toBe("Solve for [x] here.");
  });

  it("strips markdown so the tutor does not read formatting", () => {
    const text = narrationTextFromLesson(
      "## Newton's law\n- **Force** equals mass times acceleration.\n\n$F = ma$",
    );
    expect(text).toBe("Newton's law Force equals mass times acceleration. F = ma");
  });

  it("speaks LaTeX as words instead of reading commands", () => {
    expect(speakableMath("\\frac{1}{2}at^2")).toContain("1 over 2");
    expect(speakableMath("\\frac{1}{2}at^2")).toContain("squared");
    expect(speakableMath("\\sqrt{x^2 + y^2}")).toContain("square root of");
    expect(speakableMath("v \\times t \\div 2")).toContain("times");
    expect(speakableMath("\\theta \\leq 90^\\circ")).toContain("theta");
    expect(speakableMath("\\theta \\leq 90^\\circ")).toContain("less than or equal to");
    const spoken = narrationTextFromLesson("Use $\\frac{1}{2}at^2$ for distance.");
    expect(spoken).toContain("1 over 2");
    expect(spoken).toContain("squared");
    expect(spoken).not.toContain("\\frac");
    expect(speakableMath("\\vec{v} = \\hat{i} + 2\\hat{j}")).toContain("vector v");
    expect(speakableMath("\\vec{v} = \\hat{i} + 2\\hat{j}")).toContain("hat");
    expect(speakableMath("F \\propto m \\quad \\therefore a = F/m")).toContain("proportional to");
    expect(speakableMath("F \\propto m \\quad \\therefore a = F/m")).toContain("therefore");
    expect(speakableMath("\\sin^2\\theta + \\cos^2\\theta = 1")).toContain("sine");
  });

  it("prefers the model-written speak line and skips the generic closer", () => {
    const text = buildStepNarration(
      {
        kind: "answer",
        label: "Answer",
        body: "Time is 2.0 s",
        speak: "So the time of flight is two seconds. What if the speed doubled?",
      },
      2,
      3,
    );
    expect(text.startsWith("And that's the lesson.")).toBe(false);
    expect(text).toContain("[excited] Answer.");
    expect(text).toContain("So the time of flight is two seconds.");
    expect(text).toContain("What if the speed doubled?");
  });


  it("interleaves marked board beats with explanation and maps active board words", () => {
    const step = {
      kind: "concept" as const,
      label: "Slope",
      body: "Acceleration is constant.\n\n$a = 5\\,m/s$",
      speak:
        "Watch how velocity changes. [board]Acceleration is constant[/board] because the gradient stays the same. The rule is [board]a = 5\\,m/s[/board] on this graph.",
    };
    const plan = buildStepNarrationPlan(step, 0, 2);
    expect(plan.text).not.toMatch(/\[\/?board\]/i);
    expect(plan.caption).not.toMatch(/\[\/?board\]/i);
    expect(plan.segments.map((segment) => segment.source)).toEqual([
      "transcript",
      "transcript",
      "board",
      "transcript",
      "board",
      "transcript",
    ]);
    expect(plan.segments[0].text).toBe("Let's begin. Slope.");
    const firstBoard = plan.segments[2];
    expect(firstBoard.text).toBe("Acceleration is constant");
    expect(firstBoard.boardTokens).toEqual([0, 1, 2]);

    const prefixHighlight = highlightStepNarration(
      plan,
      (plan.segments[0].start + plan.segments[0].end) / 2,
    );
    expect(prefixHighlight?.source).toBe("transcript");
    expect(prefixHighlight?.boardTokenIndex).toBeNull();

    const boardHighlight = highlightStepNarration(
      plan,
      (firstBoard.start + firstBoard.end) / 2,
    );
    expect(boardHighlight?.source).toBe("board");
    expect(boardHighlight?.boardTokenIndex).not.toBeNull();
    expect(boardHighlight?.boardTokenIndex).toBeGreaterThanOrEqual(0);

    const secondBoard = plan.segments[4];
    const secondHighlight = highlightStepNarration(
      plan,
      (secondBoard.start + secondBoard.end) / 2,
    );
    expect(secondHighlight?.source).toBe("board");
    expect(secondHighlight?.boardTokenIndex).not.toBeNull();
    expect(secondHighlight?.boardTokenIndex).toBeGreaterThanOrEqual(3);

    const closingHighlight = highlightStepNarration(plan, 1);
    expect(closingHighlight?.source).toBe("transcript");
    expect(closingHighlight?.boardTokenIndex).toBeNull();
    expect(narrationTextFromLesson("Use [board]voltage[/board] here.")).toBe(
      "Use voltage here.",
    );
  });

  it("demotes invented [board] words to the transcript instead of claiming a board match", () => {
    const step = {
      kind: "concept" as const,
      label: "Push",
      body: "Voltage is push.",
      speak:
        "First explain the idea. [board]Voltage is electric pressure[/board] then connect it back.",
    };
    const plan = buildStepNarrationPlan(step, 0, 1);
    const boardSegment = plan.segments.find((segment) => segment.source === "board");
    expect(boardSegment?.text).toBe("Voltage is electric pressure");
    expect(boardSegment?.boardTokens).toEqual([0, 1, -1, -1]);
    if (!boardSegment) throw new Error("missing board segment");
    const words = narrationWordTokens(boardSegment.text);
    const progressAt = (wordIndex: number) => {
      const word = words[wordIndex];
      const local = (word.start + word.end) / 2;
      return boardSegment.start + (boardSegment.end - boardSegment.start) * local;
    };

    const matched = highlightStepNarration(plan, progressAt(0));
    expect(matched?.source).toBe("board");
    expect(matched?.boardTokenIndex).toBe(0);

    const invented = highlightStepNarration(plan, progressAt(3));
    expect(invented?.source).toBe("transcript");
    expect(invented?.boardTokenIndex).toBeNull();
  });

  it("maps board narration units across markdown, maths, code, lists and tables", () => {
    const body = [
      "## **Speed** and $v_0$",
      "",
      "- Read `v = d/t` carefully",
      "",
      "```",
      "x = 2 + y",
      "```",
      "",
      "$$a = \\frac{v}{t}$$",
      "",
      "| Name | Value |",
      "| --- | --- |",
      "| *force* | $F = ma$ |",
      "",
      "---",
    ].join("\n");
    const blocks = parseBoardMarkdown(body);
    const units = boardNarrationUnits(blocks);
    expect(units.map((unit) => unit.tokens)).toEqual([
      ["Speed"],
      ["and"],
      ["v", "sub", "0"],
      ["Read"],
      ["v"],
      ["="],
      ["d/t"],
      ["carefully"],
      ["x", "=", "2", "+", "y"],
      ["a", "=", "v", "over", "t"],
      ["Name"],
      ["Value"],
      ["force"],
      ["F", "=", "ma"],
    ]);
    expect(boardNarrationUnitsForBody(body)).toEqual(units);
    const flattened = flattenBoardNarrationUnits(units);
    expect(flattened).toHaveLength(26);
    expect(boardNarrationUnitForToken(units, 0)).toBe(0);
    expect(boardNarrationUnitForToken(units, 2)).toBe(2);
    expect(boardNarrationUnitForToken(units, 4)).toBe(2);
    expect(boardNarrationUnitForToken(units, 5)).toBe(3);
    expect(boardNarrationUnitForToken(units, 15)).toBe(9);
    expect(boardNarrationUnitForToken(units, 24)).toBe(13);
    expect(boardNarrationUnitForToken(units, 26)).toBeNull();
    expect(boardNarrationUnitForToken(units, -1)).toBeNull();
    expect(boardNarrationUnitForToken(units, null)).toBeNull();
  });

  it("strips stray board markers from board units and visible narration", () => {
    expect(stripBoardNarrationMarkers("Alpha [board]beta[/board] gamma")).toBe(
      "Alpha beta gamma",
    );
    expect(stripBoardNarrationMarkers("Alpha [BOARD]beta[/BOARD] [board gamma").trim()).toBe(
      "Alpha beta gamma",
    );
    expect(boardNarrationUnitsForBody("[board]Alpha[/board] beta [board")).toEqual([
      { tokens: ["Alpha"] },
      { tokens: ["beta"] },
    ]);
    expect(narrationTextFromLesson("Use [board]voltage[/board] here [board")).toBe(
      "Use voltage here",
    );
  });

  it("keeps captions, timed segments and board highlights inside the speech cap", () => {
    const longSpeak =
      "First sentence explains. [board]Board phrase one[/board] " +
      "reason ".repeat(260) +
      "[board]Board phrase two[/board] Ending.";
    const step = {
      kind: "step" as const,
      label: "Label [board] [board",
      body: "Board phrase one [board]\n\nBoard phrase two",
      speak: longSpeak,
    };
    const plan = buildStepNarrationPlan(step, 0, 2);
    expect(plan.text.length).toBeLessThanOrEqual(1200);
    expect(plan.caption).toBe(captionTextFromNarration(plan.text));
    expect(plan.caption).not.toMatch(/\[\/?board/i);
    expect(plan.caption).not.toContain("[board");
    expect(plan.segments.map((segment) => segment.text).join(" ")).toBe(plan.caption);
    expect(plan.segments.length).toBeGreaterThan(1);
    expect(stepTranscriptText(step, 0, 2)).toBe(plan.caption);
    expect(plan.caption.startsWith("Let's begin. Label.")).toBe(true);
    expect(highlightStepNarration(plan, 1)).not.toBeNull();

    const legacyPlan = buildStepNarrationPlan(
      { kind: "concept", label: "Long", body: "word ".repeat(400) },
      0,
      2,
    );
    expect(legacyPlan.text.length).toBeLessThanOrEqual(1200);
    expect(legacyPlan.caption).toBe(captionTextFromNarration(legacyPlan.text));
    expect(legacyPlan.segments.map((segment) => segment.text).join(" ")).toBe(
      legacyPlan.caption,
    );
  });

  it("puts the visual cue before the spoken reasoning", () => {
    const text = buildStepNarration(
      {
        kind: "concept",
        label: "Graph",
        body: "Velocity rises linearly",
        speak: "Look how the velocity climbs steadily.",
        visual: { kind: "graph", functions: [] },
      },
      0,
      3,
    );
    expect(text).toContain("Let's begin.");
    expect(text.indexOf("The graph is on the board.")).toBeLessThan(
      text.indexOf("Look how the velocity climbs steadily."),
    );

    const interactive = buildStepNarration(
      {
        kind: "step",
        label: "Try it",
        body: "Change the voltage.",
        speak: "Watch the current respond.",
        visual: { kind: "interactive", controls: [], readouts: [] },
      },
      1,
      3,
    );
    expect(interactive).toContain("Try the simulation on the board.");
    expect(interactive.indexOf("Try the simulation on the board.")).toBeLessThan(
      interactive.indexOf("Watch the current respond."),
    );

    const table = buildStepNarration(
      {
        kind: "step",
        label: "Compare",
        body: "Series and parallel.",
        speak: "Notice the difference.",
        visual: { kind: "table", headers: ["Case"], rows: [] },
      },
      1,
      3,
    );
    expect(table).toContain("The table on the board compares them.");
  });
});

describe("synthesizeNarration", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    mocks.getSession.mockReset();
  });

  it("fails fast on a permanent 401 without retrying", async () => {
    mocks.getSession.mockResolvedValue({
      data: { session: { access_token: "token" } },
    });
    const fetchMock = vi.fn().mockResolvedValue(
      jsonErrorResponse(401, JSON.stringify({ error: "Session expired" })),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(synthesizeNarrationWithRetry({ text: "Hello" })).rejects.toThrow("Session expired");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not retry when the device cannot read the audio body", async () => {
    mocks.getSession.mockResolvedValue({
      data: { session: { access_token: "token" } },
    });
    const unreadable = {
      ok: true,
      status: 200,
      blob: vi.fn().mockRejectedValue(new Error("blob out of memory")),
    } as unknown as Response;
    const fetchMock = vi.fn().mockResolvedValue(unreadable);
    vi.stubGlobal("fetch", fetchMock);

    await expect(synthesizeNarrationWithRetry({ text: "Hello" })).rejects.toThrow(
      "could not be read",
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retries a transient 429 and returns the next successful audio blob", async () => {
    vi.useFakeTimers();
    mocks.getSession.mockResolvedValue({
      data: { session: { access_token: "token" } },
    });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonErrorResponse(429, JSON.stringify({ error: "Busy" })))
      .mockResolvedValueOnce(new Response(new Blob(["audio"], { type: "audio/mpeg" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const pending = synthesizeNarrationWithRetry({ text: "Hello" });
    await vi.advanceTimersByTimeAsync(900);
    const audio = await pending;

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(audio.size).toBeGreaterThan(0);
  });

  it("uses a 35s timeout so a valid server-side fallback can finish", async () => {
    vi.useFakeTimers();
    mocks.getSession.mockResolvedValue({
      data: { session: { access_token: "token" } },
    });
    let aborted = false;
    const fetchMock = vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init.signal?.addEventListener("abort", () => {
        aborted = true;
        reject(new DOMException("aborted", "AbortError"));
      }, { once: true });
    }));
    vi.stubGlobal("fetch", fetchMock);

    const pending = synthesizeNarrationAudio({ text: "Hello" });
    const expectation = expect(pending).rejects.toMatchObject({ name: "TimeoutError" });
    await vi.advanceTimersByTimeAsync(34_999);
    expect(aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expectation;
    expect(aborted).toBe(true);
  });

  it("aborts a retry backoff immediately when the caller cancels", async () => {
    vi.useFakeTimers();
    mocks.getSession.mockResolvedValue({
      data: { session: { access_token: "token" } },
    });
    const fetchMock = vi.fn().mockResolvedValue(
      jsonErrorResponse(503, JSON.stringify({ error: "Temporarily unavailable" })),
    );
    vi.stubGlobal("fetch", fetchMock);
    const controller = new AbortController();

    const pending = synthesizeNarrationWithRetry({ text: "Hello", signal: controller.signal });
    const expectation = expect(pending).rejects.toMatchObject({ name: "AbortError" });
    await Promise.resolve();
    await Promise.resolve();
    controller.abort();
    await expectation;
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("sends low-latency Fish mode for live voice calls", async () => {
    mocks.getSession.mockResolvedValue({
      data: { session: { access_token: "token" } },
    });
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(new Blob(["audio"], { type: "audio/mpeg" }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await synthesizeNarrationAudio({ text: "Hello class.", latency: "low" });
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body.latency).toBe("low");
    expect(body.text).toBe("Hello class.");
  });

  it("keeps readable paragraphs and markdown structure in the spoken transcript", () => {
    const raw = [
      "## Key idea",
      "**Force** equals mass times acceleration. Read [the note](https://example.com) and `F = ma`.",
      "",
      "- First point",
      "- Second point with *emphasis*",
      "",
      "> Check the units.",
      "",
      "1. Solve one step.",
      "2. Check the answer.",
      "",
      "---",
    ].join("\n");
    const transcript = spokenTranscriptFromLesson(raw);
    expect(transcript).toContain("## Key idea");
    expect(transcript).toContain("Force equals mass times acceleration.");
    expect(transcript).not.toContain("**");
    expect(transcript).toContain("Read the note and");
    expect(transcript).not.toContain("https://example.com");
    expect(transcript).not.toContain("`F = ma`");
    expect(transcript).toContain("\n\n- First point\n- Second point with emphasis");
    expect(transcript).toContain("> Check the units.");
    expect(transcript).toContain("1. Solve one step.\n2. Check the answer.");
    expect(transcript).not.toContain("---");
    // Paragraph count is stable and the spoken text excludes markdown markers.
    expect(transcript.split(/\n{2,}/)).toHaveLength(4);
    const spoken = narrationTextFromLesson(raw);
    expect(spoken).toContain("Force equals mass times acceleration.");
    expect(spoken).toContain("the note");
    expect(spoken).not.toContain("https://example.com");
    expect(spoken).not.toContain("##");
    // Dotted words keep their punctuation so karaoke tokens align with speech.
    expect(narrationWordTokens("Read [the note] and 1. Solve.").map((w) => w.text)).toEqual([
      "Read",
      "[the",
      "note]",
      "and",
      "1.",
      "Solve.",
    ]);
  });

  it("splits an overlong first call sentence at a natural clause for faster audio", () => {
    const opening = "A projectile launched horizontally from a tall cliff keeps a steady horizontal speed because gravity only pulls it downward and this means the vertical and horizontal motions stay independent throughout the flight.";
    const batch = extractCallSpeechSentences(opening, 0, { first: true });
    expect(batch.sentences.length).toBeGreaterThan(0);
    expect(batch.sentences[0].length).toBeLessThanOrEqual(100);
    expect(batch.sentences[0].length).toBeLessThan(opening.length);
    expect(batch.sentences[0]).toMatch(/^A projectile launched horizontally/);
    let cursor = batch.cursor;
    const rest = extractCallSpeechSentences(opening, cursor, { flush: true });
    cursor = rest.cursor;
    expect(cursor).toBe(opening.length);
    expect([...batch.sentences, ...rest.sentences].join(" ")).toBe(opening);
  });
});
