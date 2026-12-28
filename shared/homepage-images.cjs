function imageIdentity(value) {
  if (!value || typeof value !== "string") return "";
  try {
    const url = new URL(value, "https://thegdesk.com");
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_|v$|width$|height$|w$|h$)/i.test(key)) url.searchParams.delete(key);
    }
    if (["thegdesk.com", "www.thegdesk.com"].includes(url.hostname)) {
      return url.pathname + url.search;
    }
    return url.href;
  } catch { return ""; }
}

function distinctHomeImages(items) {
  const seen = new Set();
  return (Array.isArray(items) ? items : []).map(item => {
    const key = imageIdentity(item?.data?.image);
    const homeImage = key && !seen.has(key) ? item.data.image : "";
    if (key) seen.add(key);
    return { ...item, homeImage };
  });
}

module.exports = { imageIdentity, distinctHomeImages };
