// Reads Google Tag Manager containers. Many sites load their analytics and ad tags through GTM, so
// those tags never appear in the page source: the homepage only shows the GTM snippet. The container
// itself is a public file (googletagmanager.com/gtm.js?id=GTM-XXXX) that lists every tag it runs.
// Only the container's own configuration is read, never Google's runtime code around it, which
// mentions Google domains in every container whether a tag uses them or not.
import { safeFetch } from './safe-fetch.js';
import { extractUrls } from './hosts.js';

const MAX_CONTAINERS = 2;
const CONTAINER_ID = /\bGTM-[A-Z0-9]{4,10}\b/g;

// Built-in GTM tag types and the vendor each sends data to.
const TAG_VENDORS = {
  __gaawe: ['google-analytics', 'Google Analytics event tag'],
  __gaawc: ['google-analytics', 'Google Analytics configuration tag'],
  __ua: ['google-analytics', 'Universal Analytics tag'],
  __awct: ['google-ads', 'Google Ads conversion tag'],
  __sp: ['google-ads', 'Google Ads remarketing tag'],
  __awud: ['google-ads', 'Google Ads user-provided data tag'],
  __awcc: ['google-ads', 'Google Ads calls from website tag'],
  __flc: ['google-ads', 'Floodlight counter tag'],
  __fls: ['google-ads', 'Floodlight sales tag'],
  __baut: ['microsoft-ads', 'Microsoft Advertising UET tag'],
  __bzi: ['linkedin-insight', 'LinkedIn Insight tag'],
  __hjtc: ['hotjar', 'Hotjar tracking tag'],
  __twitter_website_tag: ['x-ads', 'X (Twitter) website tag'],
};

// A Google tag (__googtag) sends to whichever product its ID belongs to.
const GOOGLE_TAG_IDS = [
  [/^G-/, 'google-analytics', 'Google tag'],
  [/^AW-/, 'google-ads', 'Google tag'],
];

/** GTM container IDs written in a page or its scripts. */
export function containerIds(text) {
  return [...new Set(String(text).match(CONTAINER_ID) || [])];
}

/** The `data` object at the top of gtm.js: the container's configuration, as JSON. */
export function containerData(js) {
  const start = js.indexOf('var data = ');
  if (start === -1) return null;
  const open = js.indexOf('{', start);
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = open; i < js.length; i++) {
    const c = js[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) {
      try {
        return JSON.parse(js.slice(open, i + 1));
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** Hostnames a template may load or send to, from its declared permissions ("https://*.cookiebot.com/*"). */
function permissionHosts(permissions) {
  const out = [];
  for (const kind of ['inject_script', 'send_pixel', 'inject_hidden_iframe']) {
    for (const pattern of permissions?.[kind]?.urls || []) {
      const m = /^https?:\/\/(\*\.)?([a-z0-9.-]+\.[a-z]{2,})/i.exec(pattern);
      if (m) out.push({ host: m[2].toLowerCase(), wildcard: Boolean(m[1]) });
    }
  }
  return out;
}

/**
 * What a container runs, as detection signals.
 * @param {object} data result of containerData
 * @param {string} id container ID, used as the evidence location
 * @returns {{ tags: { vendor: string, value: string }[], hosts: { host: string, source: string, where: string, wildcard?: boolean }[], urls: { url: string, where: string, source: string }[] }}
 */
export function containerSignals(data, id) {
  const tags = [];
  const hosts = [];
  const urls = new Set();
  const addHost = (host, wildcard = false) => {
    if (!hosts.some((h) => h.host === host)) hosts.push({ host, source: 'Google Tag Manager', where: id, ...(wildcard ? { wildcard } : {}) });
  };

  for (const tag of data?.resource?.tags || []) {
    const fn = tag.function;
    if (fn === '__paused') continue; // switched off in GTM: it does not run
    if (TAG_VENDORS[fn]) {
      const [vendor, label] = TAG_VENDORS[fn];
      tags.push({ vendor, value: `${id}: ${label}` });
    } else if (fn === '__googtag') {
      const tagId = String(tag.vtp_tagId ?? '');
      const hit = GOOGLE_TAG_IDS.find(([re]) => re.test(tagId));
      if (hit) tags.push({ vendor: hit[1], value: `${id}: ${hit[2]} ${tagId}` });
    } else if (fn === '__html' || fn === '__img') {
      // Custom HTML and custom image tags: the addresses they load.
      for (const url of extractUrls(String(tag.vtp_html ?? tag.vtp_url ?? '').replace(/<a\b[^>]*>/gi, ''))) {
        urls.add(url);
        addHost(new URL(url).hostname);
      }
    } else if (String(fn).startsWith('__cvt_')) {
      // Community templates declare where they may load scripts or send data.
      for (const { host, wildcard } of permissionHosts(data.permissions?.[fn])) addHost(host, wildcard);
    }
  }
  const seen = new Set();
  return {
    tags: tags.filter((t) => !seen.has(t.vendor + t.value) && seen.add(t.vendor + t.value)),
    hosts,
    urls: [...urls].map((url) => ({ url, where: id, source: 'Google Tag Manager' })),
  };
}

/**
 * Downloads the GTM containers a page references and returns their signals.
 * @param {string} text page source and the site's own scripts
 */
export async function readContainers(text) {
  const ids = containerIds(text);
  const result = { found: ids.length, read: 0, tags: [], hosts: [], urls: [] };
  for (const id of ids.slice(0, MAX_CONTAINERS)) {
    try {
      const res = await safeFetch(`https://www.googletagmanager.com/gtm.js?id=${id}`, { timeoutMs: 8000, maxBytes: 3_000_000 });
      const data = res.status === 200 ? containerData(res.body) : null;
      if (!data) continue;
      const s = containerSignals(data, id);
      result.read += 1;
      result.tags.push(...s.tags);
      result.hosts.push(...s.hosts);
      result.urls.push(...s.urls);
    } catch {
      /* an unreadable container is not fatal */
    }
  }
  return result;
}
