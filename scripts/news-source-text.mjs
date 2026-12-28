import { validSource, relatedHeadline } from "../shared/news-editorial.mjs";

const entities = { amp: "&", quot: '"', apos: "'", nbsp: " ", lt: "<", gt: ">", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", ndash: "–", mdash: "—" };
function plain(value) {
  return String(value || "").replace(/<[^>]*>/g, " ")
    .replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (all, code) => {
      if (code[0] !== "#") return entities[code.toLowerCase()] || all;
      const n = code[1]?.toLowerCase() === "x" ? parseInt(code.slice(2), 16) : Number(code.slice(1));
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : " ";
    }).replace(/\s+/g, " ").trim();
}

export function extractArticleText(html) {
  const structured = [];
  let restricted = false;
  function visit(value) {
    if (!value || typeof value !== "object") return;
    if (value.isAccessibleForFree === false || value.isAccessibleForFree === "False") restricted = true;
    if (typeof value.articleBody === "string") structured.push(plain(value.articleBody));
    for (const child of Object.values(value)) if (typeof child === "object") visit(child);
  }
  for (const match of String(html).matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try { visit(JSON.parse(match[1])); } catch {}
  }
  if (restricted) return "";
  const cleaned = String(html).replace(/<(script|style|nav|aside|footer|figure|header)\b[^>]*>[\s\S]*?<\/\1>/gi, " ");
  const blocks = [...cleaned.matchAll(/<article\b[^>]*>([\s\S]*?)<\/article>/gi)].map(m => m[1]);
  if (!blocks.length) blocks.push(...[...cleaned.matchAll(/<main\b[^>]*>([\s\S]*?)<\/main>/gi)].map(m => m[1]));
  for (const block of blocks) {
    structured.push([...block.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map(m => plain(m[1])).filter(t => t.split(/\s+/).length >= 8).join("\n\n"));
  }
  return structured.sort((a, b) => b.length - a.length)[0] || "";
}

export async function fetchSourceText(item) {
  if (!validSource(item.source, item.url, item.publishedAt)) return "";
  try {
    const response = await fetch(item.url, { headers: { Accept: "text/html" }, signal: AbortSignal.timeout(15000) });
    if (!response.ok || (response.url && !validSource(item.source, response.url, item.publishedAt))) return "";
    const html = await response.text();
    if (html.length > 2500000) return "";
    const text = extractArticleText(html).slice(0, 12000);
    return text.split(/\s+/).length >= 160 && relatedHeadline(text, item.title) ? text : "";
  } catch { return ""; }
}
