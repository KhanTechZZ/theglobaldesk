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
