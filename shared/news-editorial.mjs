const publishers = new Map([
  ["BBC News", ["bbc.com", "bbc.co.uk"]],
  ["Deutsche Welle", ["dw.com"]],
  ["Al Jazeera", ["aljazeera.com"]]
]);

export function validSource(name, address, publishedAt, now = Date.now()) {
  try {
    const url = new URL(address);
    const time = new Date(publishedAt).getTime();
    const hosts = publishers.get(name) || [];
    return url.protocol === "https:" &&
      hosts.some(host => url.hostname === host || url.hostname.endsWith("." + host)) &&
      Number.isFinite(time) && time <= now + 10 * 60 * 1000 && now - time <= 48 * 60 * 60 * 1000;
  } catch { return false; }
}

// Flag new numeric figures for review. This is a limited check, not fact checking.
export function hasOnlySourcedNumbers(text, source) {
  const numbers = value => String(value || "").match(/\b\d+(?:[.,]\d+)*\b/g) || [];
  const allowed = new Set(numbers(source));
  return numbers(text).every(number => allowed.has(number));
}

export function relatedHeadline(title, sourceTitle) {
  const stop = new Set("the and for from with into over after says said amid this that news has have was were".split(" "));
  const terms = value => new Set((String(value || "").toLowerCase().match(/[a-z0-9]{3,}/g) || [])
    .filter(word => !stop.has(word)).map(word => word.length > 5 ? word.replace(/ies$/, "y").replace(/(?:ing|ed|s)$/, "") : word));
  const original = terms(sourceTitle);
  return [...terms(title)].filter(word => original.has(word)).length >= 2;
}

// Keep attribution in prose while removing standalone source lists and links.
export function cleanNewsBody(value) {
  return String(value || "")
    .replace(/!?\[([^\]]*)\]\(https?:\/\/[^\s)]+(?:\s+["'][^"']*["'])?\)/gi, "$1")
    .replace(/<a\b[^>]*>([\s\S]*?)<\/a>/gi, "$1")
    .replace(/https?:\/\/[^\s<>\])]+/gi, "")
    .replace(/^\s*(?:#{1,6}\s*)?(?:sources?|references|further reading|read more)\s*:?[ \t]*(?:\r?\n[\s\S]*)?$/im, "")
    .replace(/^\s*(?:source|via)\s*:\s*[^\n]*$/gim, "")
    .replace(/[ \t]+\n/g, "\n").trim();
}

export function editorialIssue(article) {
  const length = key => String(article?.[key] || "").trim().length;
  if (length("title") < 45 || length("title") > 110) return "Headline must be 45–110 characters";
  if (length("seoTitle") < 50 || length("seoTitle") > 80) return "SEO title must be 50–80 characters";
  if (length("description") < 100 || length("description") > 180) return "Description must be 100–180 characters";
  if (length("seoDescription") < 140 || length("seoDescription") > 170) return "SEO description must be 140–170 characters";
  const body = String(article?.body || "").trim();
  const words = body.split(/\s+/).filter(Boolean).length;
  if (words < 150 || words > 350 || body.split(/\n\s*\n/).filter(p => p.trim()).length < 3) {
    return "Body must contain 150–350 words in at least three paragraphs";
  }
  return "";
}
