import test from "node:test";
import assert from "node:assert/strict";
import { buildDeviceLink } from "../src/deviceActions.mjs";

test("opens known apps and searches inside them", () => {
  assert.deepEqual(buildDeviceLink({ action: "open", target: "YouTube" }), { url: "https://www.youtube.com", label: "Open Youtube" });
  assert.equal(buildDeviceLink({ action: "play", target: "spotify", query: "Arijit Singh" }).url, "https://open.spotify.com/search/Arijit%20Singh");
  assert.equal(buildDeviceLink({ action: "search", query: "BCCI news" }).url, "https://www.google.com/search?q=BCCI%20news");
  assert.equal(buildDeviceLink({ action: "play", query: "lofi" }).url, "https://www.youtube.com/results?search_query=lofi");
});

test("calls, messages, email and directions are prefilled, never sent", () => {
  assert.equal(buildDeviceLink({ action: "call", recipient: "+91 98765 43210" }).url, "tel:+919876543210");
  assert.equal(buildDeviceLink({ action: "whatsapp", recipient: "+91 98765 43210", text: "On my way" }).url, "https://wa.me/919876543210?text=On%20my%20way");
  assert.equal(buildDeviceLink({ action: "email", recipient: "a@b.com", query: "Hi there" }).url, "mailto:a@b.com?subject=Hi%20there");
  assert.equal(buildDeviceLink({ action: "navigate", query: "Pune station" }).url, "https://www.google.com/maps/dir/?api=1&destination=Pune%20station");
  assert.ok("error" in buildDeviceLink({ action: "call", recipient: "mom" }));
});

test("only http(s) websites are opened", () => {
  assert.equal(buildDeviceLink({ target: "github.com/Ishan11032005GitHub" }).url, "https://github.com/Ishan11032005GitHub");
  assert.ok("error" in buildDeviceLink({ target: "javascript:alert(1)" }));
  assert.ok("error" in buildDeviceLink({ target: "file:///etc/passwd" }));
  assert.ok("error" in buildDeviceLink({ target: "some random app" }));
});
