import { search as ddgSearch, SafeSearchType } from "duck-duck-scrape";
import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import TurndownService from "turndown";

export interface SearchResultItem {
  query: string;
  title: string;
  url: string;
  snippet: string;
  markdownContent?: string;
  provider: "bing-rss" | "ddg-lite" | "ddg-scrape";
}

interface RawSearchHit {
  title: string;
  url: string;
  snippet: string;
  provider: SearchResultItem["provider"];
}

const turndown = new TurndownService({
  headingStyle: "atx",
  codeBlockStyle: "fenced",
});

const BROWSER_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Accept:
    "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
};

function decodeXmlEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 7000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Tier 1: Bing public RSS search feed — zero keys, zero JS, clean XML, reliable in 2026.
 */
async function searchViaBingRss(
  query: string,
  maxResults: number
): Promise<RawSearchHit[]> {
  const url = `https://www.bing.com/search?format=rss&q=${encodeURIComponent(query)}&setlang=en-US&cc=US`;
  const res = await fetchWithTimeout(
    url,
    { headers: { ...BROWSER_HEADERS, Accept: "application/rss+xml, application/xml, text/xml" } },
    7000
  );
  if (!res.ok) {
    throw new Error(`Bing RSS HTTP ${res.status}`);
  }
  const xml = await res.text();
  const hits: RawSearchHit[] = [];
  const itemRe = /<item>([\s\S]*?)<\/item>/gi;
  let m: RegExpExecArray | null;

  while ((m = itemRe.exec(xml)) !== null && hits.length < maxResults) {
    const block = m[1];
    const titleMatch = block.match(/<title>([\s\S]*?)<\/title>/i);
    const linkMatch = block.match(/<link>([\s\S]*?)<\/link>/i);
    const descMatch = block.match(/<description>([\s\S]*?)<\/description>/i);

    const link = linkMatch ? decodeXmlEntities(linkMatch[1]) : "";
    if (!link.startsWith("http")) continue;

    hits.push({
      title: titleMatch ? decodeXmlEntities(titleMatch[1]) : "Result",
      url: link,
      snippet: descMatch ? decodeXmlEntities(descMatch[1]) : "",
      provider: "bing-rss",
    });
  }

  return hits;
}

/**
 * Tier 2: DuckDuckGo Lite via POST (avoids the GET 202 bot challenge on html.duckduckgo.com).
 */
async function searchViaDdgLite(
  query: string,
  maxResults: number
): Promise<RawSearchHit[]> {
  const res = await fetchWithTimeout(
    "https://lite.duckduckgo.com/lite/",
    {
      method: "POST",
      headers: {
        ...BROWSER_HEADERS,
        "Content-Type": "application/x-www-form-urlencoded",
        Origin: "https://lite.duckduckgo.com",
        Referer: "https://lite.duckduckgo.com/",
      },
      body: `q=${encodeURIComponent(query)}&kl=us-en`,
    },
    7000
  );

  if (!res.ok || res.status === 202) {
    throw new Error(`DDG Lite HTTP ${res.status}`);
  }

  const html = await res.text();
  const { document } = parseHTML(html);

  interface LiteNode {
    textContent: string | null;
    getAttribute: (name: string) => string | null;
  }

  const links = Array.from(
    document.querySelectorAll("a.result-link")
  ) as LiteNode[];
  const snippets = Array.from(
    document.querySelectorAll("td.result-snippet")
  ) as LiteNode[];

  const hits: RawSearchHit[] = [];
  for (let i = 0; i < links.length && hits.length < maxResults; i++) {
    let href = links[i].getAttribute("href") || "";
    if (href.startsWith("//")) href = `https:${href}`;
    if (href.includes("uddg=")) {
      const m = href.match(/uddg=([^&]+)/);
      if (m) href = decodeURIComponent(m[1]);
    }
    if (!href.startsWith("http")) continue;

    hits.push({
      title: (links[i].textContent || "Result").trim(),
      url: href,
      snippet: (snippets[i]?.textContent || "").replace(/\s+/g, " ").trim(),
      provider: "ddg-lite",
    });
  }

  return hits;
}

/**
 * Tier 3: duck-duck-scrape fallback.
 */
async function searchViaDdgScrape(
  query: string,
  maxResults: number
): Promise<RawSearchHit[]> {
  const ddg = await ddgSearch(query, { safeSearch: SafeSearchType.MODERATE });
  return (ddg.results || []).slice(0, maxResults).map((r) => ({
    title: r.title,
    url: r.url,
    snippet: r.description || "",
    provider: "ddg-scrape" as const,
  }));
}

async function scrapePageToMarkdown(
  url: string,
  timeoutMs = 5500
): Promise<string> {
  try {
    const res = await fetchWithTimeout(url, { headers: BROWSER_HEADERS }, timeoutMs);
    if (!res.ok) return "";
    const contentType = res.headers.get("content-type") || "";
    if (
      !contentType.includes("text/html") &&
      !contentType.includes("text/plain")
    ) {
      return "";
    }

    const html = await res.text();
    const { document } = parseHTML(html);

    document
      .querySelectorAll("script, style, noscript, nav, footer, iframe, svg")
      .forEach((el: { remove: () => void }) => el.remove());

    const reader = new Readability(
      document as unknown as ConstructorParameters<typeof Readability>[0]
    );
    const article = reader.parse();
    if (!article || !article.content) return "";

    return turndown
      .turndown(article.content)
      .replace(/\n{3,}/g, "\n\n")
      .slice(0, 3200)
      .trim();
  } catch {
    return "";
  }
}

async function searchSingleQuery(
  query: string,
  maxResults = 3
): Promise<SearchResultItem[]> {
  let rawItems: RawSearchHit[] = [];

  try {
    rawItems = await searchViaBingRss(query, maxResults);
  } catch (err) {
    console.warn(`[mine-search] Bing RSS failed for "${query}":`, err instanceof Error ? err.message : err);
  }

  if (rawItems.length === 0) {
    try {
      rawItems = await searchViaDdgLite(query, maxResults);
    } catch (err) {
      console.warn(`[mine-search] DDG Lite failed for "${query}":`, err instanceof Error ? err.message : err);
    }
  }

  if (rawItems.length === 0) {
    try {
      rawItems = await searchViaDdgScrape(query, maxResults);
    } catch (err) {
      console.warn(`[mine-search] DDG Scrape failed for "${query}":`, err instanceof Error ? err.message : err);
    }
  }

  return Promise.all(
    rawItems.map(async (item) => {
      const md = await scrapePageToMarkdown(item.url);
      return {
        query,
        title: item.title,
        url: item.url,
        snippet: item.snippet,
        markdownContent: md || item.snippet,
        provider: item.provider,
      };
    })
  );
}

export async function executeParallelWebSearch(
  queries: string[],
  maxResultsPerQuery = 3
): Promise<{ results: SearchResultItem[]; providerUsed: string }> {
  const uniqueQueries = Array.from(
    new Set(queries.map((q) => q.trim()).filter(Boolean))
  ).slice(0, 5);

  // Stagger requests by 220ms each to prevent burst bot-throttling
  const perQueryResults = await Promise.all(
    uniqueQueries.map(async (q, idx) => {
      if (idx > 0) {
        await new Promise((r) => setTimeout(r, idx * 220));
      }
      return searchSingleQuery(q, maxResultsPerQuery);
    })
  );

  const flat = perQueryResults.flat();
  const providers = Array.from(new Set(flat.map((r) => r.provider)));
  const providerUsed =
    providers.length > 0
      ? `Zero-Key Web Search (${providers.join(", ")})`
      : "Zero-Key Web Search (0 hits)";

  return { results: flat, providerUsed };
}

/**
 * Dynamic tool schema anchored to the live system clock so models never search outdated years.
 */
export function createWebSearchToolSchema(now: Date = new Date()) {
  const year = now.getFullYear();
  const isoDate = now.toISOString().split("T")[0];
  return {
    type: "function" as const,
    function: {
      name: "web_search",
      description: `Search the live web as of today (${isoDate}, year ${year}) and extract clean Markdown page content. Pass 1 to 5 focused sub-queries in \`queries\`. When searching for latest/current info, ALWAYS use year ${year} (never outdated years like 2024 or 2025).`,
      parameters: {
        type: "object",
        properties: {
          queries: {
            type: "array",
            items: { type: "string" },
            description: `1 to 5 concise search queries executed concurrently (use ${year} for current pricing/news).`,
          },
        },
        required: ["queries"],
      },
    },
  };
}

export const WEB_SEARCH_TOOL_SCHEMA = createWebSearchToolSchema(new Date());
