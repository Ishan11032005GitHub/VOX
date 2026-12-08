import test from "node:test";
import assert from "node:assert/strict";
import { detectResponseModeCommand } from "../src/responseMode.mjs";

test("spoken instructions switch to text-only playback and back to voice", () => {
  assert.equal(detectResponseModeCommand("Please stop speaking and reply in text only"), "text");
  assert.equal(detectResponseModeCommand("Don't speak, just transcribe my responses"), "text");
  assert.equal(detectResponseModeCommand("Not speaking but transcribing the responses"), "text");
  assert.equal(detectResponseModeCommand("Ab phir se bolo"), "voice");
  assert.equal(detectResponseModeCommand("go back to default mode"), "voice");
});

test("negated instructions do not accidentally silence the assistant", () => {
  assert.equal(detectResponseModeCommand("Don't stop speaking"), "voice");
  assert.equal(detectResponseModeCommand("The actor was not speaking clearly"), null);
  assert.equal(detectResponseModeCommand("Tell me about text-only transcripts"), null);
});
