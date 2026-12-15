import test from "node:test";
import assert from "node:assert/strict";
import { cleanNewsParams, parseNewsRss } from "../dist/news.js";

test("parses Google News RSS items and strips the source suffix", () => {
  const xml = `<rss><channel><item><title>Rohit &amp; Kohli named in squad - ESPNcricinfo</title><pubDate>Tue, 15 Dec 2026 10:00:00 GMT</pubDate><source url="x">ESPNcricinfo</source></item><item><title><![CDATA[Markets rally]]></title><source url="y">Mint</source></item></channel></rss>`;
  assert.deepEqual(parseNewsRss(xml), [
    { title: "Rohit & Kohli named in squad", source: "ESPNcricinfo", published: "2026-12-15T10:00:00.000Z" },
    { title: "Markets rally", source: "Mint", published: "" }
  ]);
});

test("news parameters are validated", () => {
  assert.deepEqual(cleanNewsParams({ query: " BCCI ", language: "HI", country: "us" }), { query: "BCCI", language: "hi", country: "US" });
  assert.deepEqual(cleanNewsParams({ language: "english", country: "../x" }), { query: "", language: "en", country: "IN" });
});

import { cleanPlace, describeWeatherCode } from "../dist/weather.js";
test("weather helpers clean input and describe codes", () => {
  assert.equal(cleanPlace(" Pune<script> "), "Pune script");
  assert.equal(describeWeatherCode(95), "thunderstorm");
  assert.equal(describeWeatherCode(1234), "unknown conditions");
});

test("parses Bing-style RSS with News:Source", () => {
  const xml = `<rss><channel><item><title>BCCI names squad</title><link>https://www.bing.com/x</link><pubDate>Tue, 15 Dec 2026 12:00:00 GMT</pubDate><News:Source>The Hindu</News:Source></item></channel></rss>`;
  assert.deepEqual(parseNewsRss(xml), [{ title: "BCCI names squad", source: "The Hindu", published: "2026-12-15T12:00:00.000Z" }]);
});
