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
    const source = tag(block, "source");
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

export async function fetchLatestNews(input: { query?: unknown; language?: unknown; country?: unknown }): Promise<NewsResult> {
  const { query, language, country } = cleanNewsParams(input);
  const key = `${query}|${language}|${country}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.result;
  const locale = `hl=${language}-${country}&gl=${country}&ceid=${country}:${language}`;
  const url = query
    ? `https://news.google.com/rss/search?q=${encodeURIComponent(`${query} when:3d`)}&${locale}`
    : `https://news.google.com/rss?${locale}`;
  const response = await fetch(url, { headers: { "User-Agent": "VoxNews/1.0" }, signal: AbortSignal.timeout(8_000) });
  if (!response.ok) throw new Error(`News feed returned ${response.status}`);
  const result: NewsResult = { fetchedAt: new Date().toISOString(), query: query || null, items: parseNewsRss(await response.text()) };
  cache.set(key, { at: Date.now(), result });
  if (cache.size > 200) cache.delete(cache.keys().next().value!);
  return result;
}
