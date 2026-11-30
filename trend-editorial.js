(function (root) {
  'use strict';

  var signals = [
    ['Global conflicts', /\b(war|conflict|invasion|attack|airstrike|ceasefire|hostage|military|refugee|sanction|nuclear|palestin(?:e|ian|ians|a)|gaza|ukraine|russia|iran|israel|sudan|myanmar|congo|yemen|haiti|lebanon|syria|afghanistan|taiwan|hamas|hezbollah|houthi|taliban|libya|missile|bombing|peace talks)\b/i],
    ['Politics & elections', /\b(election\w*|president|government|parliament|prime minister|politic\w*|senate|congress|minister|policy|trump|putin|zelensky|netanyahu|biden|xi jinping|united nations|campaign|ballot|referendum|legislation|summit)\b/i],
    ['Economy & business', /\b(economy|inflation|stock market|stocks|currency|debt|gold|silver|oil|trade|tariff|interest rate|jobs|bank|business|bitcoin|nasdaq|shares|finance|earnings|crypto|forex|reserve|fuel price|cost of living|recession)\b/i],
    ['Weather & disasters', /\b(earthquake|flood|storm|cyclone|hurricane|wildfire|drought|typhoon|tsunami|disaster|tornado|volcano|landslide|evacuation|emergency alert|weather warning)\b/i],
    ['Health & medicine', /\b(outbreak|epidemic|pandemic|public health|healthcare|health act|disease|virus|coronavirus|covid|vaccine|medicine|medical)\b/i],
    ['Technology & AI', /\b(artificial intelligence|\bai\b|cyberattack|cybersecurity|technology|tech|software|chatgpt|openai|nvidia|chip|data breach|data center|robotics|quantum)\b/i],
    ['Science & space', /\b(space|spacex|nasa|scientist|science|research|mission|telescope|astronomy|satellite|mars|moon landing|rocket launch)\b/i],
    ['Law & justice', /\b(international criminal court|war crimes|court ruling|supreme court|judge|legal|trial|verdict|prosecutor|arrest warrant|human rights)\b/i],
    ['Social issues', /\b(immigration|poverty|human rights|protest|minimum wage|homelessness|strike action|workers strike)\b/i]
  ];
  var noise = /\b(vs\.?|versus|match|scorecard|standings|league|tournament|cricket|football|soccer|basketball|tennis|nfl|nba|fifa|uefa|player|season|celebrity|actor|actress|singer|album|movie|film|netflix|tv show|reality show|war eagle|adesanya|horoscope|recipe|weather tomorrow|weather today|weather forecast|local weather|club|contra|posiciones|partido|fixture|lineup|classification)\b/i;
  var stopWords = new Set(['about','after','again','also','and','are','from','into','latest','more','news','over','search','searches','the','their','this','today','trend','trending','with','world','worldwide','year','result','results','2026','2027']);
  var numberFormat = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

  function normalize(value) {
    return String(value || '').toLocaleLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ')
      .replace(/\belections\b/g, 'election').replace(/\belection results\b/g, 'election');
  }

  function category(topic) {
    var title = String(topic && topic.title || '');
    var normalizedTitle = normalize(title);
    if (!title || noise.test(title) || /^(ai|artificial intelligence|technology|tech|economy|market|stocks|finance|business|science|weather|virus|government|politics|election|war)$/.test(normalizedTitle)) return '';
    for (var i = 0; i < signals.length; i++) if (signals[i][1].test(title)) return signals[i][0];
    return '';
  }

  function volumeFor(topic, country) {
    return Number(country ? ((topic.marketVolumes || {})[country]) : topic.volumeValue) || 0;
  }

  function displayTitle(value) {
    return String(value || '').toLocaleLowerCase().replace(/(^|[\s:–—-])([\p{L}])/gu, function (_match, separator, letter) {
      return separator + letter.toLocaleUpperCase();
    }).replace(/\b(ai|nasa|nato|icc|un|eu|uk|us|uae)\b/gi, function (word) {
      return ({ ai: 'AI', nasa: 'NASA', nato: 'NATO', icc: 'ICC', un: 'UN', eu: 'EU', uk: 'UK', us: 'US', uae: 'UAE' })[word.toLocaleLowerCase()];
    }).replace(/\bopenai\b/gi, 'OpenAI');
  }

  function marketCount(topic) {
    return Number(topic.marketCount) || (Array.isArray(topic.markets) ? topic.markets.length : 0);
  }

  function eligible(topic, country) {
    var group = category(topic);
    var volume = volumeFor(topic, country);
    if (!group || volume < 1000) return false;
    if (country) return (topic.markets || []).indexOf(country) !== -1;
    return marketCount(topic) >= 2 || (group === 'Global conflicts' && volume >= 10000);
  }

  function titleTokens(value) {
    return normalize(value).split(' ').filter(function (token) { return token.length > 2 && !stopWords.has(token); });
  }

  function relatedTerms(topic) {
    var terms = [topic.title];
    if (Array.isArray(topic.breakdown)) terms = terms.concat(topic.breakdown);
    var marketBreakdown = topic.marketBreakdown || {};
    Object.keys(marketBreakdown).forEach(function (market) {
      if (Array.isArray(marketBreakdown[market])) terms = terms.concat(marketBreakdown[market]);
    });
    return Array.from(new Set(terms.map(normalize).filter(function (term) { return term.length >= 6; })));
  }

  function sameStory(a, b, aCategory, bCategory) {
    if (aCategory !== bCategory) return false;
    var aTokens = Array.from(new Set(titleTokens(a.title)));
    var bTokens = Array.from(new Set(titleTokens(b.title)));
    var sharedTokens = aTokens.filter(function (token) { return bTokens.indexOf(token) !== -1; });
    var smallerTitle = Math.min(aTokens.length, bTokens.length);
    if (sharedTokens.length >= 2 && sharedTokens.length / Math.max(1, smallerTitle) >= .6) return true;
    var bTerms = new Set(relatedTerms(b));
    var sharedTerms = relatedTerms(a).filter(function (term) { return bTerms.has(term); });
    return sharedTerms.length >= 2;
  }

  function relatedQueries(members, primary) {
    var candidates = [];
    members.forEach(function (topic) {
      if (topic !== primary && topic.title) candidates.push(topic.title);
    });
    members.forEach(function (topic) {
      if (Array.isArray(topic.breakdown)) candidates = candidates.concat(topic.breakdown.slice(0, 12));
    });
    var seen = new Set([normalize(primary.title)]);
    return candidates.filter(function (term) {
      var key = normalize(term);
      if (!key || seen.has(key) || noise.test(key)) return false;
      seen.add(key);
      return true;
    }).slice(0, 5);
  }

  function select(topics, country) {
    var candidates = (Array.isArray(topics) ? topics : []).filter(function (topic) { return eligible(topic, country); });
    candidates.sort(function (a, b) { return volumeFor(b, country) - volumeFor(a, country); });
    var groups = [];
    candidates.forEach(function (topic) {
      var topicCategory = category(topic);
      var match = groups.find(function (group) {
        return group.category === topicCategory && group.members.some(function (member) {
          return sameStory(member, topic, group.category, topicCategory);
        });
      });
      if (match) match.members.push(topic);
      else groups.push({ category: topicCategory, members: [topic] });
    });
    return groups.map(function (group) {
      group.members.sort(function (a, b) { return volumeFor(b, country) - volumeFor(a, country); });
      var primary = group.members[0];
      var startTimes = [];
      var seenMarkets = new Set();
      var marketVolumes = Object.create(null);
      group.members.forEach(function (member) {
        var marketTime = country && member.marketStartedAt && member.marketStartedAt[country];
        var start = marketTime || member.startedAt;
        if (start && !Number.isNaN(Date.parse(start))) startTimes.push(start);
        (member.markets || []).forEach(function (market) { seenMarkets.add(market); });
        Object.keys(member.marketVolumes || {}).forEach(function (market) {
          marketVolumes[market] = (marketVolumes[market] || 0) + (Number(member.marketVolumes[market]) || 0);
        });
        if (!country && member.marketStartedAt) {
          Object.keys(member.marketStartedAt).forEach(function (market) {
            var marketStart = member.marketStartedAt[market];
            if (marketStart && !Number.isNaN(Date.parse(marketStart))) startTimes.push(marketStart);
          });
        }
      });
      startTimes.sort(function (a, b) { return Date.parse(a) - Date.parse(b); });
      if (country) seenMarkets = new Set([country]);
      var topMarkets = country ? [country] : Object.keys(marketVolumes).sort(function (a, b) { return marketVolumes[b] - marketVolumes[a]; }).slice(0, 3);
      if (!topMarkets.length) topMarkets = Array.from(seenMarkets).slice(0, 3);
      var trackedVolume = Object.keys(marketVolumes).reduce(function (sum, market) { return sum + marketVolumes[market]; }, 0);
      var marketCount = country ? 1 : Math.max(seenMarkets.size, Number(primary.marketCount) || 0);
      return {
        topic: primary,
        title: primary.title,
        displayTitle: displayTitle(primary.title),
        category: group.category,
        volumeValue: volumeFor(primary, country),
        volume: numberFormat.format(volumeFor(primary, country)) + '+',
        startedAt: startTimes[0] || null,
        active: group.members.some(function (member) { return member.active === true; }),
        marketCount: marketCount,
        markets: Array.from(seenMarkets),
        topMarkets: topMarkets,
        topMarketShare: !country && trackedVolume && topMarkets.length ? Math.round(marketVolumes[topMarkets[0]] / trackedVolume * 100) : null,
        members: group.members,
        variants: relatedQueries(group.members, primary),
        variantCount: Math.max(0, group.members.length - 1)
      };
    }).sort(function (a, b) { return b.volumeValue - a.volumeValue; });
  }

  function findCoverage(group, stories) {
    var groupTokens = Array.from(new Set(group.members ? group.members.flatMap(function (topic) { return titleTokens(topic.title); }) : titleTokens(group.title)));
    var best = null;
    var bestScore = 0;
    (stories || []).forEach(function (story) {
      var anchor = story.querySelector('h3 a');
      if (!anchor) return;
      var storyTokens = new Set(titleTokens(anchor.textContent));
      var shared = groupTokens.filter(function (token) { return storyTokens.has(token); });
      var score = shared.length;
      var singleStrongEntity = shared.some(function (token) { return token.length >= 7; });
      if ((score >= 2 || singleStrongEntity) && score > bestScore) {
        best = {
          href: anchor.href,
          title: anchor.textContent.trim(),
          description: story.getAttribute('data-trend-description') || ''
        };
        bestScore = score;
      }
    });
    return best;
  }

  root.GDEditorialTrends = { category: category, displayTitle: displayTitle, select: select, findCoverage: findCoverage };
})(window);
