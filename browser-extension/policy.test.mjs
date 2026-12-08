import test from "node:test";
import assert from "node:assert/strict";
import { isSensitiveField, normalizePublicUrl, permissionPattern } from "./policy.mjs";

test("browser URLs allow public HTTP and HTTPS origins only", () => {
  assert.equal(normalizePublicUrl("https://example.com/a").href, "https://example.com/a");
  assert.equal(permissionPattern("https://example.com/path"), "https://example.com/*");
  for (const value of [
    "javascript:alert(1)",
    "file:///etc/passwd",
    "http://localhost:3000",
    "http://127.0.0.1",
    "http://192.168.1.1",
    "https://user:pass@example.com"
  ]) {
    assert.throws(() => normalizePublicUrl(value), undefined, value);
  }
});

test("sensitive credential and payment fields are identified", () => {
  assert.equal(isSensitiveField("Current password"), true);
  assert.equal(isSensitiveField("cc-number"), true);
  assert.equal(isSensitiveField("Cardholder expiration"), true);
  assert.equal(isSensitiveField("Search the web"), false);
});
