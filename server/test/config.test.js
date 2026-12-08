import test from "node:test";
import assert from "node:assert/strict";
import { INSTRUCTIONS, MODEL, SESSION_CONFIG, VOICE } from "../dist/config.js";

test("Realtime session uses the current GA session shape", () => {
  assert.equal(SESSION_CONFIG.type, "realtime");
  assert.equal(SESSION_CONFIG.model, MODEL);
  assert.ok(MODEL.startsWith("gpt-realtime"));
});

test("session enables semantic turn-taking and barge-in", () => {
  const detection = SESSION_CONFIG.audio.input.turn_detection;
  assert.equal(detection.type, "semantic_vad");
  assert.equal(detection.interrupt_response, true);
  assert.equal(detection.create_response, true);
});

test("session enables noise reduction and live input transcription", () => {
  assert.equal(SESSION_CONFIG.audio.input.noise_reduction.type, "near_field");
  assert.equal(SESSION_CONFIG.audio.input.transcription.model, "gpt-4o-mini-transcribe");
});

test("voice instructions disclose AI identity and support code-switching", () => {
  assert.match(INSTRUCTIONS, /AI voice assistant/i);
  assert.match(INSTRUCTIONS, /Hindi and Hinglish/i);
  assert.equal(SESSION_CONFIG.audio.output.voice, VOICE);
});
