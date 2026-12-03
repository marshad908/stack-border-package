// Finds a site's privacy policy and subprocessor page, and checks which vendors they name.
// GDPR asks companies to tell visitors who receives their data, so a vendor that the scan
// finds but the policy never names is worth a look.
import { safeFetch } from './safe-fetch.js';
import { htmlToLines } from './page-watch.js';
import { listVendors } from './vendors.js';
import { isOwnHost, registrableDomain } from './hosts.js';

// Link text or address of a privacy policy, in the languages most EU sites use.
const PRIVACY_LINK = /privacy|datenschutz|confidentialit|privacidad|privacit|privacybeleid|integritet|personvern|tietosuoja|prywatno/i;
const SUBPROCESSOR_LINK = /sub-?processors?|unterauftragsverarbeiter|sous-traitants/i;
// Cookie and third-party pages: many sites name their trackers there rather than in the policy.
const COOKIE_LINK = /cookie|third[-_ ]?part(?:y|ies)|drittanbieter/i;
const FALLBACK_PATHS = ['/privacy-policy', '/privacy'];
// At most this many cookie or third-party pages are read, to keep a scan fast.
const MAX_COOKIE_PAGES = 2;
// Services that host a company's cookie policy for it. Any other site is never read as a cookie page:
// "see Google's cookie policy" or allaboutcookies.org would make every Google service look named.
const POLICY_HOSTS = new Set(['iubenda.com', 'termly.io', 'cookiebot.com', 'cookieyes.com', 'termsfeed.com', 'privacypolicies.com', 'freeprivacypolicy.com', 'getterms.io', 'enzuzo.com']);

// Words every privacy policy uses. A page without them is not a policy (for example a homepage
// that a single-page app serves for every path).
const POLICY_WORDS = /personal data|personal information|privacy|datenschutz|données personnelles|datos personales|dati personali|persoonsgegevens|GDPR|DSGVO|RGPD/i;
const COOKIE_WORDS = /cookie/i;

// A policy shorter than this was most likely rendered by JavaScript, so its text cannot be judged.
const MIN_READABLE_CHARS = 1500;

// Many policies name the company rather than the product ("Google", "AWS"): that counts as named.
const COMPANY_NAMES = {
  Google: ['Google'],
  Microsoft: ['Microsoft', 'Azure'],
  Amazon: ['Amazon', 'AWS'],
  Meta: ['Meta', 'Facebook', 'Instagram'],
  Adobe: ['Adobe'],
  Salesforce: ['Salesforce'],
  Oracle: ['Oracle'],
  Twilio: ['Twilio'],
  Atlassian: ['Atlassian'],
  Cloudflare: ['Cloudflare'],
};

/** Links in a page whose address or text looks like a privacy policy, a subprocessor list or a cookie page. */
export function findPolicyLinks(html, baseUrl) {
  const privacy = [];
  const subprocessors = [];
  const cookies = [];
  for (const [, href, text] of String(html).matchAll(/<a\b[^>]*?\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    if (href.startsWith('#')) continue;
    let url;
    try {
      url = new URL(href, baseUrl);
    } catch {
      continue;
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') continue;
    const label = `${url.pathname} ${text.replace(/<[^>]+>/g, ' ')}`;
    url.hash = '';
    if (SUBPROCESSOR_LINK.test(label)) {
      subprocessors.push(url.href);
      continue;
    }
    // "Privacy and cookie policy" is both: it stays a policy candidate and is read only once.
    if (COOKIE_LINK.test(label) && looksLikeCookiePage(url.pathname, text)) cookies.push(url.href);
    // A link whose address does not look like a policy may be a page about privacy (a privacy consultancy's
    // services, a blog post). Such links are only tried after the usual policy addresses, see checkPrivacyPolicy.
    if (PRIVACY_LINK.test(label)) privacy.push({ href: url.href, ...policyRank(url.pathname, text) });
  }
  // The best match first: a marketing page such as /privacy-focused-analytics also says "privacy".
  const best = new Map();
  for (const link of privacy.sort((a, b) => b.total - a.total)) if (!best.has(link.href)) best.set(link.href, link);
  return {
    privacy: [...best.keys()],
    policyLike: [...best.values()].filter((link) => link.path > 0).map((link) => link.href),
    subprocessors: [...new Set(subprocessors)],
    cookies: [...new Set(cookies)],
  };
}

/**
 * True when a cookie or third-party link points to the site's cookie notice rather than to a page that only
 * mentions cookies (a case study about cookie compliance, an audit service for third parties).
 */
function looksLikeCookiePage(pathname, linkHtml) {
  const path = pathname.toLowerCase();
  const last = path.replace(/\.(html?|php|aspx?|pdf)$/, '').split('/').filter(Boolean).pop() ?? '';
  const text = linkHtml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  return (
    /^(cookies?|cookie[-_]?(policy|notice|statement|declaration|information|info)|third[-_]?part(y|ies).*)$/.test(last) ||
    (/cookie/.test(last) && /polic|notice|statement|declaration/.test(last)) ||
    (/privacy|polic|legal/.test(path) && /cookie|third[-_]?part/.test(last)) ||
    /^(cookies?|cookie (policy|notice|statement|declaration)|(privacy (and|&) )?cookies? policy)$/.test(text)
  );
}

/**
 * How much a privacy link looks like the policy itself rather than a page that mentions privacy, by its
 * address and by its text. Only the address is trusted on its own: a privacy consultancy's menu item
 * "Privacy" leads to its services.
 */
function policyRank(pathname, linkHtml) {
  const text = linkHtml.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
  let path = 0;
  if (/\/(privacy|datenschutz)[-_]?(policy|notice|statement|erklaerung|erklärung)?(\.html?)?\/?$/i.test(pathname)) path += 2;
  // "Privacy & cookies" (/privacy-and-cookies) is a common footer link to a combined policy.
  if (/\/privacy[-_](and[-_]|&[-_]?)?cookies?\b/i.test(pathname)) path += 2;
  // Not "gdpr": privacy consultancies sell /gdpr-audit and similar services.
  if (/polic|polityk|politi[qc]|legal|notice|statement|datenschutz|privacybeleid|privacyverklaring|informativa/i.test(pathname)) path += 1;
  if (/\/(data[-_]?)?(privacy|prywatnosc|privacidad|confidentialite|riservatezza)([-_](and[-_])?(data[-_]?)?protection)?\/?$/i.test(pathname)) path += 1;

  let byText = 0;
  if (/^(data )?(privacy|data protection|datenschutz\S*|politique de confidentialit\S*|polityka prywatno\S*|pol[ií]tica de privacidad|privacybeleid|privacyverklaring|informativa (sulla )?privacy)( policy| notice| statement)?$/i.test(text)) byText += 2;
  else if (/^privacy (&|and) cookies?\b/i.test(text)) byText += 2;
  else if (/privacy|data protection/i.test(text) && /\b(policy|notice|statement)\b/i.test(text)) byText += 1;
  return { path, total: path + byText };
}

/** True when `name` appears as a whole word that starts with a capital, so "we may resend" is not "Resend". */
function namesProperNoun(text, name) {
  const lower = text.toLowerCase();
  const needle = name.toLowerCase();
  for (let at = lower.indexOf(needle); at !== -1; at = lower.indexOf(needle, at + 1)) {
    const before = text[at - 1];
    const after = text[at + needle.length];
    const wholeWord = !(before && /[\p{L}\p{N}]/u.test(before)) && !(after && /[\p{L}\p{N}]/u.test(after));
    // Names written in lower case on purpose (bunny.net) may match in lower case too.
    if (wholeWord && (!/\p{Ll}/u.test(text[at]) || /^\p{Ll}/u.test(name))) return true;
  }
  return false;
}

// Short forms that are ordinary words: every policy writes "Customer", so "Customer.io" needs its full name.
const COMMON_WORD_SHORT_FORMS = new Set(['customer', 'mailbox', 'fly', 'judge', 'cal']);

/** A vendor named like a domain ("bunny.net") is often written without it ("Bunny"). */
function nameVariants(name) {
  const domainLike = /^([a-z0-9-]+)\.[a-z]{2,}$/i.exec(name);
  if (!domainLike || COMMON_WORD_SHORT_FORMS.has(domainLike[1].toLowerCase())) return [name];
  return [name, domainLike[1][0].toUpperCase() + domainLike[1].slice(1)];
}

/** Ids of every vendor in the database that a text names, by product or by company. */
export function vendorsNamedIn(text) {
  const companiesNamed = Object.values(COMPANY_NAMES).filter((aliases) => aliases.some((alias) => namesProperNoun(text, alias)));

  const named = new Set();
  for (const vendor of listVendors()) {
    const byCompany = companiesNamed.some((aliases) => aliases.some((alias) => namesProperNoun(vendor.name, alias)));
    if (byCompany || nameVariants(vendor.name).some((name) => namesProperNoun(text, name))) named.add(vendor.id);
  }
  return named;
}

async function readPage(url, words = POLICY_WORDS, allowPrivate = false) {
  try {
    const res = await safeFetch(url, { timeoutMs: 10_000, maxBytes: 3_000_000, allowPrivate });
    if (res.status >= 400) return null;
    // A PDF cannot be read here. It is still the policy, so the report can say "found, could not read".
    const type = String(res.headers?.['content-type'] ?? '');
    if (/application\/pdf/i.test(type) || /\.pdf$/i.test(new URL(res.url).pathname)) return { url: res.url, text: '', html: '', pdf: true };
    const text = htmlToLines(res.body).join('\n');
    return words.test(text) ? { url: res.url, text, html: res.body } : null;
  } catch {
    return null;
  }
}

/** Same page, ignoring a trailing slash and the fragment. */
function samePage(a, b) {
  const clean = (u) => String(u).replace(/#.*$/, '').replace(/\/+$/, '').replace(/^(https?:\/\/)www\./i, '$1').toLowerCase();
  return clean(a) === clean(b);
}

/**
 * Reads the privacy policy, the subprocessor page and up to two cookie or third-party pages, when the
 * homepage or the policy links them. A vendor named on any of these pages counts as named.
 * @param {string} homepageHtml
 * @param {string} homepageUrl final URL of the homepage
 * @param {{ allowPrivate?: boolean }} [options] `allowPrivate` exists for tests; never enable it for user input.
 * @returns {Promise<{ status: 'read'|'unreadable'|'not-found', url: string|null, subprocessorsUrl: string|null, cookiePageUrls: string[], namedVendorIds: string[] }>}
 */
export async function checkPrivacyPolicy(homepageHtml, homepageUrl, { allowPrivate = false } = {}) {
  const links = findPolicyLinks(homepageHtml, homepageUrl);
  // Links that look like a policy first, then the usual addresses, and only then links that merely say
  // "Privacy" (on a privacy consultancy's site that is often a service page).
  const strong = links.policyLike.slice(0, 2);
  const fallbacks = FALLBACK_PATHS.map((p) => new URL(p, homepageUrl).href).filter((url) => !strong.some((s) => samePage(s, url)));
  const weak = links.privacy.filter((url) => !links.policyLike.includes(url)).slice(0, 2);

  // An HTML policy is preferred over a PDF one, which can be found but not read.
  let policy = null;
  let pdfPolicy = null;
  for (const [i, url] of [...strong, ...fallbacks, ...weak].entries()) {
    if (pdfPolicy && i >= strong.length + fallbacks.length) break;
    const page = await readPage(url, POLICY_WORDS, allowPrivate);
    // An address that redirects to the homepage is not a policy, even though the homepage says "privacy".
    if (!page || samePage(page.url, homepageUrl)) continue;
    // WordPress answers a missing /privacy with the closest post ("privacy-enhancing-technologies"): a usual
    // address only counts when it lands on an address that looks like a policy.
    if (fallbacks.includes(url) && !samePage(page.url, url) && policyRank(new URL(page.url).pathname, '').path === 0) continue;
    if (page.pdf) pdfPolicy ??= page;
    else {
      policy = page;
      break;
    }
  }
  policy ??= pdfPolicy;
  // The subprocessor list and the cookie page are often linked from the policy rather than from the homepage.
  const policyLinks = policy ? findPolicyLinks(policy.html, policy.url) : { subprocessors: [], cookies: [] };
  const subprocessorLink = links.subprocessors[0] ?? policyLinks.subprocessors[0];
  const subprocessors = subprocessorLink ? await readPage(subprocessorLink, POLICY_WORDS, allowPrivate) : null;

  // Cookie pages only add names to a policy that was found: on their own they are not a privacy policy.
  const cookiePages = [];
  if (policy) {
    const seen = [policy.url, homepageUrl, subprocessors?.url].filter(Boolean);
    const siteHost = new URL(homepageUrl).hostname;
    const allowed = (url) => {
      const host = new URL(url).hostname;
      return isOwnHost(host, siteHost) || POLICY_HOSTS.has(registrableDomain(host));
    };
    const cookieLinks = [...links.cookies, ...policyLinks.cookies].filter(
      (url, i, all) => allowed(url) && !seen.some((s) => samePage(s, url)) && all.findIndex((u) => samePage(u, url)) === i,
    );
    for (const url of cookieLinks.slice(0, MAX_COOKIE_PAGES)) {
      const page = await readPage(url, COOKIE_WORDS, allowPrivate);
      if (page?.text && !seen.some((s) => samePage(s, page.url))) cookiePages.push(page);
    }
  }

  // Readability is judged on the policy and subprocessor list only, so a long cookie page cannot hide a
  // policy that JavaScript builds in the browser.
  const pages = [policy, subprocessors].filter(Boolean);
  const text = pages.map((p) => p.text).join('\n');
  let status = 'read';
  if (!pages.length) status = 'not-found';
  else if (text.length < MIN_READABLE_CHARS) status = 'unreadable';
  const allText = [...pages, ...cookiePages].map((p) => p.text).join('\n');

  return {
    status,
    url: policy?.url ?? null,
    subprocessorsUrl: subprocessors?.url ?? null,
    cookiePageUrls: status === 'read' ? cookiePages.map((p) => p.url) : [],
    namedVendorIds: status === 'read' ? [...vendorsNamedIn(allText)].sort() : [],
  };
}
