// Latest headlines from the public Google News RSS feed. No API key needed.
export type NewsItem = { title: string; source: string; published: string };
export type NewsResult = { fetchedAt: string; query: string | null; items: NewsItem[] };

const cache = new Map<string, { at: number; result: NewsResult }>();
const CACHE_MS = 5 * 60 * 1000;

const decode = (value: string) => value
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
  .replace(/&#(\d+);/g, (_m, code) => String.fromCodePoint(Number(code)))
  .replace(/&amp;/g, "&").replace(/<[^>]+>/g, "").trim();

const tag = (block: string, name: string) => decode(block.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`))?.[1] ?? "");

export function parseNewsRss(xml: string, limit = 8): NewsItem[] {
  const items: NewsItem[] = [];
  for (const match of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const block = match[1];
    const link = tag(block, "link");
    let host = "";
    try { host = new URL(link).hostname.replace(/^www\./, ""); } catch { /* no link */ }
    const source = tag(block, "source") || tag(block, "News:Source") || (host && !host.endsWith("bing.com") ? host : "");
    let title = tag(block, "title");
    if (source && title.endsWith(` - ${source}`)) title = title.slice(0, -(source.length + 3));
    const date = new Date(tag(block, "pubDate"));
    if (title) items.push({ title, source, published: Number.isNaN(date.getTime()) ? "" : date.toISOString() });
    if (items.length >= limit) break;
  }
  return items;
}

export function cleanNewsParams(input: { query?: unknown; language?: unknown; country?: unknown }) {
  const query = typeof input.query === "string" ? input.query.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 120) : "";
  const language = typeof input.language === "string" && /^[a-z]{2}$/i.test(input.language) ? input.language.toLowerCase() : "en";
  const country = typeof input.country === "string" && /^[a-z]{2}$/i.test(input.country) ? input.country.toUpperCase() : "IN";
  return { query, language, country };
}

const BROWSER_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
  "Accept": "application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8",
  "Accept-Language": "en-IN,en;q=0.9"
};

const CRICKET = /\b(cricket|bcci|ipl|test match|odi|t20|rohit|kohli|gill|agarkar|gambhir|bumrah|selector|team india|world cup)\b/i;

function feedUrls(query: string, language: string, country: string): Array<{ name: string; url: string }> {
  const locale = `hl=${language}-${country}&gl=${country}&ceid=${country}:${language}`;
  const urls = query
    ? [
        { name: "Google News", url: `https://news.google.com/rss/search?q=${encodeURIComponent(`${query} when:3d`)}&${locale}` },
        { name: "Bing News", url: `https://www.bing.com/news/search?q=${encodeURIComponent(query)}&format=rss&setlang=${language}&cc=${country}` }
      ]
    : [
        { name: "Google News", url: `https://news.google.com/rss?${locale}` },
        { name: "Bing News", url: `https://www.bing.com/news/search?q=${encodeURIComponent(country === "IN" ? "India top news" : "top news")}&format=rss&setlang=${language}&cc=${country}` }
      ];
  if (CRICKET.test(query)) urls.push({ name: "ESPNcricinfo", url: "https://www.espncricinfo.com/rss/content/story/feeds/0.xml" });
  return urls;
}

/** Tries several public news feeds in turn and returns the first that has items. */
export async function fetchLatestNews(input: { query?: unknown; language?: unknown; country?: unknown }): Promise<NewsResult & { feed?: string }> {
  const { query, language, country } = cleanNewsParams(input);
  const key = `${query}|${language}|${country}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.result;
  const failures: string[] = [];
  for (const feed of feedUrls(query, language, country)) {
    try {
      const response = await fetch(feed.url, { headers: BROWSER_HEADERS, redirect: "follow", signal: AbortSignal.timeout(7_000) });
      if (!response.ok) { failures.push(`${feed.name}: HTTP ${response.status}`); continue; }
      const items = parseNewsRss(await response.text());
      if (!items.length) { failures.push(`${feed.name}: no items`); continue; }
      const result = { fetchedAt: new Date().toISOString(), query: query || null, feed: feed.name, items };
      cache.set(key, { at: Date.now(), result });
      if (cache.size > 200) cache.delete(cache.keys().next().value!);
      return result;
    } catch (error) {
      failures.push(`${feed.name}: ${error instanceof Error ? error.name : "error"}`);
    }
  }
  console.error("All news feeds failed", failures.join("; "));
  throw new Error(`All news feeds failed (${failures.join("; ")})`);
}
