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

import { detectStopCommand } from "../src/responseMode.mjs";

test("short stop commands are detected in English and Hindi", () => {
  for (const phrase of ["Stop.", "wait wait", "Vox, hold on", "bas karo", "ruko", "रुको", "okay that's enough"]) assert.equal(detectStopCommand(phrase), true, phrase);
});

test("ordinary sentences mentioning stop are not treated as commands", () => {
  assert.equal(detectStopCommand("which bus stop is closest to the station near me"), false);
  assert.equal(detectStopCommand("don't stop"), false);
  assert.equal(detectStopCommand("tell me about cricket"), false);
});
