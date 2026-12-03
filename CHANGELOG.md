# Changelog

All notable changes to this package are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow [Semantic Versioning](https://semver.org/).

## [0.5.1] - 2026-12-03

### Fixed

- Privacy policy check on the sites of privacy consultancies and other sites whose menus say "Privacy": a link is only taken for the policy straight away when its address looks like one (`/privacy`, `/legal/...`, `/polityka-prywatnosci`, `/data-privacy`). Links that only say "Privacy" (often a service page) are tried after `/privacy-policy` and `/privacy`.
- `/privacy-policy` or `/privacy` that redirects to the homepage, or (as WordPress does for a missing page) to an unrelated post, is no longer taken for the policy.
- A policy published as a PDF is reported as found but unreadable, with its address, instead of reading the next link on the page.
- Cookie pages: only links that point to a cookie notice are read, not pages that merely mention cookies or third parties (case studies, audit services). The same page with and without `www.` is read once.
- Policy links in Polish, French, Spanish, Dutch and Italian, and "Privacy & cookies" links, are recognised by their address and text.

Checked on 250 European SaaS sites: no site lost a policy that was found correctly before; three more policies were found, three PDF policies are now reported as unreadable, and one site no longer has its staging homepage taken for the policy.

## [0.5.0] - 2026-12-03

### Added

- Privacy policy check: up to two cookie or third-party pages linked from the homepage or the policy are read too (`/cookie-policy`, "Third parties we use", and cookie policies hosted on iubenda, Termly, Cookiebot and similar services). A vendor named there counts as named. Pages on other sites, such as "Google's cookie policy" or general guides about cookies, are never read. In a hand check of ten UK SaaS sites this removed wrong "not named" findings on four of them (one site lists 11 of its vendors only in a cookie policy hosted on iubenda).
- `privacyPolicy.cookiePageUrls`: the cookie pages that were read.
- `checkPrivacyPolicy(html, url, { allowPrivate })` for tests against a local server.

### Changed

- Whether a policy counts as readable is still judged on the policy and subprocessor list alone: a long cookie page cannot make a policy that is built by JavaScript look read.

## [0.4.0] - 2026-11-27

### Added

- Google Tag Manager: the containers a homepage loads are read (`googletagmanager.com/gtm.js`, up to two). Their built-in tags (Google Analytics, Google Ads, Floodlight, Microsoft Advertising, LinkedIn Insight, Hotjar, X), the addresses in custom HTML tags and the hosts community templates may load from are reported with the evidence source `Google Tag Manager`. Paused tags are skipped, and Google's runtime code around the configuration is never matched. In a 40-site benchmark against a real browser this, together with the new vendors below, raised the share of vendors found from 50% to 87%.
- `report.coverage.tagManager` (`{ found, read }`) and a `tags` progress step.
- 9 vendors that B2B sites load, often through GTM: Ahrefs Web Analytics, ZoomInfo, Reddit Pixel, 6sense, Leadfeeder (Dealfront, Germany), Mouseflow (Denmark), StackAdapt, Chili Piper and Warmly.
- More addresses for existing vendors: HubSpot's EU hosts (`js-eu1.hs-scripts.com` and others) and ad pixel, the Meta pixel image (`facebook.com/tr`), Hotjar, TikTok, X, CookieYes and OneTrust.
- URLs in custom HTML tags are matched in full (`redditstatic.com/ads/pixel.js`), not only by host.

### Fixed

- Privacy policies: Customer.io, mailbox.org, Fly.io, Judge.me and Cal.com no longer count as named when a policy only uses the ordinary word ("Customer", "mailbox").

## [0.3.0] - 2026-11-13

### Added

- Shopify themes: the platform is recognised from `layout/theme.liquid`, and apps embedded in the theme (`shopify://apps/...`) are reported.
- WordPress: installed plugins are recognised by their folder name in `wp-content/plugins` and from `wpackagist-plugin/*` in `composer.json`. Plugin code and WordPress core are not read, so services a plugin merely supports are not reported.
- `composer.json` is read for PHP dependencies (Laravel, Symfony and other PHP apps).
- Template files are read: Liquid, Twig, HTML, Handlebars, Nunjucks, ERB and EJS.
- 13 vendors, among them Jetpack (Automattic), Wordfence, Sucuri, OneSignal, Tidio, Judge.me, Okendo, Loox, Yotpo, Gorgias, Recharge, Omnisend and Privy, and Composer, WordPress plugin and Shopify app rules for 53 existing vendors.
- `report.coverage.repo` counts WordPress plugins and Shopify apps.

## [0.2.0] - 2026-11-13

### Added

- Privacy policy check: a domain scan finds the site's privacy policy and subprocessor page, and lists the confirmed vendors they do not name (`report.privacyPolicy`). Together with `--repo` it also covers server-side vendors. An unreadable policy is reported as such, never as missing vendors.
- `checkPrivacyPolicy` and `vendorsNamedIn` exports.

### Changed

- A domain scan without `--repo` now says plainly that server-side vendors cannot be seen from outside, and shows the command that includes them.

## [0.1.2] - 2026-11-12

### Fixed

- Repository scan: tag scripts written as a URL in source code are found, such as Google Analytics (`googletagmanager.com/gtag/js`) and Google Tag Manager (`gtm.js`). Before, only plain hostnames were matched, so vendors whose pattern includes a path were missed.
- Domain scan: the progress message now counts all of the site's own script files ("8 of 63 script files read"), not only the ones that were read.

## [0.1.1] - 2026-11-12

### Fixed

- Progress messages use the singular for one item ("1 vendor found", "1 of 1 script file read").

## [0.1.0] - 2026-11-12

First public release.

### Added

- `stackborder` command line tool: scan a domain, a repository, or both, with `--json`, `--fail-under`, `--upload` and `--version`.
- Domain scan using DNS (MX, SPF, TXT, NS, CNAME, PTR), HTTP headers, the `Content-Security-Policy` header, resources loaded by the homepage and up to 8 of the site's own script files.
- Repository scan of `package.json`, `requirements*.txt`, `pyproject.toml` (PEP 621 and Poetry), `Pipfile`, common deploy configs, API hosts in source code and variable names in `.env.example` files. Real `.env` files are never read.
- `report.coverage` and `report.unrecognized`: every report states what was checked and lists third-party domains that match no known vendor.
- Detection of anti-bot challenge pages, reported instead of being scanned as the real site.
- Vendor database with 189 vendors, their jurisdiction, EU data-region options, subprocessor pages and EU alternatives.
- Sovereignty score (0–100, grades A–E) with a published formula.
- EU AI Act inventory suggestions for detected AI vendors.
- `safeFetch` with protection against server-side request forgery, and subprocessor page snapshots and diffs.
- TypeScript type definitions.
