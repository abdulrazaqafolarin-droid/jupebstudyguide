import { assert, assertStrictEquals } from "jsr:@std/assert@1";
import {
  MAX_AUDIO_BYTES,
  MAX_TRANSCRIBE_BASE64_CHARS,
  audioFileExtension,
  cleanLanguageHint,
  cleanTranscript,
  decodedBase64ByteLength,
  normalizeAllowedAudioMime,
} from "./whiteboard-transcription.ts";

Deno.test("whiteboard transcription validates supported audio MIME types and codec parameters", () => {
  assertStrictEquals(normalizeAllowedAudioMime(" audio/webm ; codecs=opus "), "audio/webm");
  assertStrictEquals(normalizeAllowedAudioMime("audio/mp4;codecs=mp4a.40.2"), "audio/mp4");
  assertStrictEquals(normalizeAllowedAudioMime("AUDIO/OGG;CODECS=OPUS"), "audio/ogg");

  assertStrictEquals(normalizeAllowedAudioMime("audio/webm;codecs=opus;bitrate=high"), null);
  assertStrictEquals(normalizeAllowedAudioMime("audio/webm;codec=opus"), null);
  assertStrictEquals(normalizeAllowedAudioMime("audio/webm;codecs="), null);
  assertStrictEquals(normalizeAllowedAudioMime("video/webm;codecs=opus"), null);
  assertStrictEquals(normalizeAllowedAudioMime("text/plain"), null);
  assertStrictEquals(normalizeAllowedAudioMime(""), null);
  assertStrictEquals(normalizeAllowedAudioMime(undefined), null);
  assertStrictEquals(normalizeAllowedAudioMime("x".repeat(121)), null);
});

Deno.test("whiteboard transcription maps supported bases to upload extensions", () => {
  assertStrictEquals(audioFileExtension("audio/webm"), "webm");
  assertStrictEquals(audioFileExtension("audio/ogg"), "ogg");
  assertStrictEquals(audioFileExtension("audio/mp4"), "m4a");
  assertStrictEquals(audioFileExtension("audio/x-m4a"), "m4a");
  assertStrictEquals(audioFileExtension("audio/mpeg"), "mp3");
  assertStrictEquals(audioFileExtension("audio/mp3"), "mp3");
  assertStrictEquals(audioFileExtension("audio/x-wav"), "wav");
  assertStrictEquals(audioFileExtension("audio/aac"), "aac");
  assertStrictEquals(audioFileExtension("audio/flac"), "flac");
  assertStrictEquals(audioFileExtension("audio/unknown"), "webm");
});

Deno.test("whiteboard transcription validates base64 size and shape before decoding", () => {
  const bytes = new Uint8Array([104, 101, 108, 108, 111]);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const base64 = btoa(binary);
  assertStrictEquals(decodedBase64ByteLength(base64), bytes.length);

  assertStrictEquals(decodedBase64ByteLength(""), null);
  assertStrictEquals(decodedBase64ByteLength("abc"), null, "base64 length must be a multiple of four");
  assertStrictEquals(decodedBase64ByteLength("****"), null);
  assertStrictEquals(decodedBase64ByteLength("!!!="), null);
  assertStrictEquals(decodedBase64ByteLength("a".repeat(MAX_TRANSCRIBE_BASE64_CHARS + 4)), null);

  // A six MiB audio clip is accepted; seven MiB is rejected before the model.
  assert(MAX_AUDIO_BYTES === 6 * 1024 * 1024);
  const oversized = new Uint8Array(MAX_AUDIO_BYTES + 1);
  let oversizedBinary = "";
  for (const byte of oversized) oversizedBinary += String.fromCharCode(byte);
  assert(decodedBase64ByteLength(btoa(oversizedBinary))! > MAX_AUDIO_BYTES);
});

Deno.test("whiteboard transcription cleans model transcript and language hints", () => {
  assertStrictEquals(cleanTranscript("  ```\nHello   world.\n```  "), "Hello world.");
  assertStrictEquals(cleanTranscript('"Quoted transcript."').length <= 2_000, true);
  assertStrictEquals(cleanTranscript("a".repeat(2_100)).length, 2_000);
  assertStrictEquals(cleanTranscript("\n\t"), "");

  assertStrictEquals(cleanLanguageHint(" yo "), "yo");
  assertStrictEquals(cleanLanguageHint("en-NG"), "en-NG");
  assertStrictEquals(cleanLanguageHint("ha"), "ha");
  assertStrictEquals(cleanLanguageHint("<script>"), "en");
  assertStrictEquals(cleanLanguageHint("not-a-language"), "en");
  assertStrictEquals(cleanLanguageHint(42), "en");
  assertStrictEquals(cleanLanguageHint(undefined), "en");
});
