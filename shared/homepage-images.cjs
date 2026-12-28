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
  const beirutAlternatives = [
    {
      image: "/images/newsroom/library/beirut-airport-airbus.jpg",
      alt: "Middle East Airlines Airbus at Beirut airport",
      credit: "Captainm / Wikimedia Commons · CC BY-SA 3.0",
      source: "https://commons.wikimedia.org/wiki/File:MEA_F-OMRA_AIRBUS_A320_BEY_0434.JPG",
      license: "https://creativecommons.org/licenses/by-sa/3.0/"
    },
    {
      image: "/images/newsroom/library/beirut-airport-airlines.jpg",
      alt: "Three Middle East Airlines aircraft at Beirut airport",
      credit: "MEA707 / Wikimedia Commons · Public domain",
      source: "https://commons.wikimedia.org/wiki/File:Three_Middle_East_Airlines_Airbus_A321.jpg"
    },
    {
      image: "/images/newsroom/library/beirut-airport-night.jpg",
      alt: "Rafic Hariri International Airport at night",
      credit: "Captainm / Wikimedia Commons · CC BY-SA 3.0",
      source: "https://commons.wikimedia.org/wiki/File:Beirut_Airport_DSC_0439.JPG",
      license: "https://creativecommons.org/licenses/by-sa/3.0/"
    }
  ];
  return (Array.isArray(items) ? items : []).map(item => {
    const key = imageIdentity(item?.data?.image);
    let homeImage = item?.data?.image || "";
    let homeImageCredit;
    if (key && seen.has(key) && /\bBeirut\b/i.test(item.data.title || "") && /\bairport\b/i.test(item.data.title || "")) {
      homeImageCredit = beirutAlternatives.find(photo => !seen.has(imageIdentity(photo.image)));
      if (homeImageCredit) homeImage = homeImageCredit.image;
    }
    if (homeImage) seen.add(imageIdentity(homeImage));
    return { ...item, homeImage, homeImageCredit };
  });
}

module.exports = { imageIdentity, distinctHomeImages };
