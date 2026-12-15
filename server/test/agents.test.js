import test from "node:test";
import assert from "node:assert/strict";
import { agentSystemPrompt, parseAgentRequest, splitPass } from "../dist/agents.js";

test("agent requests are validated and the roster always includes host and agent", () => {
  assert.equal(parseAgentRequest({ agent: "Nobody", host: "Charon" }), null);
  const req = parseAgentRequest({ agent: "Puck", host: "Charon", request: "say hi", roster: ["Sulafat", "evil"], transcript: [{ speaker: "You", text: "hello" }] });
  assert.deepEqual(req.roster, ["Charon", "Puck", "Sulafat"]);
  assert.match(agentSystemPrompt(req), /You are Puck/);
  assert.match(agentSystemPrompt(req), /Charon is hosting/);
});

test("handoff markers are parsed and stripped", () => {
  assert.deepEqual(splitPass("Great idea! [[PASS:sulafat]]", ["Charon", "Puck", "Sulafat"], "Puck"), { text: "Great idea!", passTo: "Sulafat" });
  assert.deepEqual(splitPass("Just me here. [[PASS:Puck]]", ["Charon", "Puck"], "Puck"), { text: "Just me here.", passTo: null });
});
