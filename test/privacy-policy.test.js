import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { checkPrivacyPolicy, findPolicyLinks, vendorsNamedIn } from '../src/privacy-policy.js';
import { buildReport } from '../src/report.js';
import { startServer } from './helpers.js';

const LONG = ' We process personal data as described in this privacy policy.'.repeat(40);

/** A local site: path -> html. Everything else is a 404. */
async function site(pages) {
  return startServer((req, res) => {
    const html = pages[req.url];
    const type = req.url.endsWith('.pdf') ? 'application/pdf' : 'text/html';
    res.writeHead(html === undefined ? 404 : 200, { 'content-type': type });
    res.end(html ?? 'not found');
  });
}

describe('checkPrivacyPolicy', () => {
  it('counts vendors named on a cookie page linked from the policy', async () => {
    const server = await site({
      // Another site's cookie page (here a general guide) is never read: it would name vendors this site does not.
      '/privacy': `<h1>Privacy policy</h1><p>Payments go through Stripe.${LONG}</p>
        <a href="https://www.allaboutcookies.org/">About cookies</a> <a href="/cookies">Cookie policy</a>`,
      '/cookies': '<h1>Cookies</h1><p>We use Hotjar for heatmaps. This cookie expires after a year.</p>',
    });
    try {
      const home = '<a href="/privacy">Privacy</a>';
      const result = await checkPrivacyPolicy(home, `${server.url}/`, { allowPrivate: true });
      assert.equal(result.status, 'read');
      assert.deepEqual(result.cookiePageUrls, [`${server.url}/cookies`]);
      assert.ok(result.namedVendorIds.includes('stripe'));
      assert.ok(result.namedVendorIds.includes('hotjar'));
    } finally {
      await server.close();
    }
  });

  it('never lets a cookie page make an unreadable policy readable', async () => {
    const server = await site({
      '/privacy': '<div id="app">Privacy</div><a href="/cookies">Cookies</a>',
      '/cookies': `<h1>Cookies</h1><p>We use Hotjar. Every cookie is listed here.${LONG}</p>`,
    });
    try {
      const result = await checkPrivacyPolicy('<a href="/privacy">Privacy</a>', `${server.url}/`, { allowPrivate: true });
      assert.equal(result.status, 'unreadable');
      assert.deepEqual(result.namedVendorIds, []);
      assert.deepEqual(result.cookiePageUrls, []);
    } finally {
      await server.close();
    }
  });

  it('tries the usual addresses before a menu link that only says "Privacy", and skips redirects to the homepage', async () => {
    // A privacy consultancy: "Privacy" in the menu is its services, /privacy-policy goes back to the homepage.
    const server = await startServer((req, res) => {
      if (req.url === '/privacy-policy') {
        res.writeHead(301, { location: '/' });
        return res.end();
      }
      const pages = {
        '/': `<h1>Privacy consultants</h1><p>${LONG}</p>`,
        '/privacy': `<h1>Privacy notice</h1><p>We use Hotjar.${LONG}</p>`,
        '/privacy-services/': `<h1>Our privacy services</h1><p>We work with Stripe.${LONG}</p>`,
      };
      res.writeHead(pages[req.url] ? 200 : 404, { 'content-type': 'text/html' });
      res.end(pages[req.url] ?? 'not found');
    });
    try {
      const result = await checkPrivacyPolicy('<a href="/privacy-services/">Privacy</a>', `${server.url}/`, { allowPrivate: true });
      assert.equal(result.url, `${server.url}/privacy`);
      assert.ok(result.namedVendorIds.includes('hotjar'));
      assert.ok(!result.namedVendorIds.includes('stripe'));
    } finally {
      await server.close();
    }
  });

  it('reports a PDF policy as found but unreadable, and claims nothing', async () => {
    // /privacy redirects to a blog post, as WordPress does for a missing page: that is not the policy either.
    const server = await startServer((req, res) => {
      if (req.url === '/privacy') {
        res.writeHead(301, { location: '/privacy-enhancing-technologies/' });
        return res.end();
      }
      const pages = {
        '/files/privacy-notice.pdf': '%PDF-1.7 binary',
        '/privacy-enhancing-technologies/': `<h1>Privacy-enhancing technologies</h1><p>${LONG}</p>`,
        '/services/privacy-team/': `<h1>Our privacy team</h1><p>${LONG}</p>`,
      };
      const type = req.url.endsWith('.pdf') ? 'application/pdf' : 'text/html';
      res.writeHead(pages[req.url] ? 200 : 404, { 'content-type': type });
      res.end(pages[req.url] ?? 'not found');
    });
    try {
      const home = '<a href="/files/privacy-notice.pdf">Privacy notice</a> <a href="/services/privacy-team/">Privacy team</a>';
      const result = await checkPrivacyPolicy(home, `${server.url}/`, { allowPrivate: true });
      assert.equal(result.status, 'unreadable');
      assert.equal(result.url, `${server.url}/files/privacy-notice.pdf`);
      assert.deepEqual(result.namedVendorIds, []);
    } finally {
      await server.close();
    }
  });

  it('reads a combined privacy and cookie policy once, and skips pages that are not about cookies', async () => {
    const server = await site({
      '/privacy-and-cookies': `<h1>Privacy and cookie policy</h1><p>${LONG}</p>`,
      '/third-party-integrations': '<h1>Integrations</h1><p>Connect your Salesforce account.</p>',
    });
    try {
      const home = '<a href="/privacy-and-cookies">Privacy &amp; cookies</a> <a href="/third-party-integrations">Third-party apps</a>';
      const result = await checkPrivacyPolicy(home, `${server.url}/`, { allowPrivate: true });
      assert.equal(result.status, 'read');
      assert.deepEqual(result.cookiePageUrls, []);
      assert.ok(!result.namedVendorIds.includes('salesforce'));
    } finally {
      await server.close();
    }
  });
});

describe('findPolicyLinks', () => {
  it('finds privacy and subprocessor links by address or by text, in several languages', () => {
    const html = `
      <a href="/legal/privacy-policy">Privacy</a>
      <a href="/impressum">Impressum</a>
      <a href="https://acme.example/de/datenschutz#top">Datenschutzerklärung</a>
      <a href="/trust/list"><span>Sub-processors</span></a>
      <a href="mailto:privacy@acme.example">Email us</a>`;
    assert.deepEqual(findPolicyLinks(html, 'https://acme.example/'), {
      privacy: ['https://acme.example/legal/privacy-policy', 'https://acme.example/de/datenschutz'],
      policyLike: ['https://acme.example/legal/privacy-policy', 'https://acme.example/de/datenschutz'],
      subprocessors: ['https://acme.example/trust/list'],
      cookies: [],
    });
  });

  it('finds cookie and third-party pages, and keeps a combined privacy and cookie policy a policy', () => {
    const html = `
      <a href="/cookie-policy">Cookies</a>
      <a href="/legal/third-parties">Who we share data with</a>
      <a href="/privacy-and-cookies">Privacy &amp; cookie policy</a>
      <a href="#" onclick="openBanner()">Cookie settings</a>`;
    const links = findPolicyLinks(html, 'https://acme.example/');
    assert.deepEqual(links.cookies, [
      'https://acme.example/cookie-policy',
      'https://acme.example/legal/third-parties',
      'https://acme.example/privacy-and-cookies',
    ]);
    assert.deepEqual(links.privacy, ['https://acme.example/privacy-and-cookies']);
    assert.deepEqual(links.policyLike, ['https://acme.example/privacy-and-cookies']);
  });

  it('trusts the address, not the link text, to tell a policy from a page about privacy', () => {
    // Marketing pages and the service pages of a privacy consultancy say "privacy" too.
    const html = `
      <a href="/privacy-focused-web-analytics">Privacy-first analytics</a>
      <a href="/privacy-services/">Privacy</a>
      <a href="/gdpr-audit/">GDPR audit</a>
      <a href="/legal/privacy-notice">Privacy notice</a>
      <a href="/pl/polityka-prywatnosci/">Polityka prywatności</a>
      <a href="/data-privacy">Data privacy</a>`;
    const links = findPolicyLinks(html, 'https://acme.example/');
    assert.deepEqual(links.policyLike, [
      'https://acme.example/legal/privacy-notice',
      'https://acme.example/pl/polityka-prywatnosci/',
      'https://acme.example/data-privacy',
    ]);
    assert.ok(links.privacy.includes('https://acme.example/privacy-services/'), 'kept as a last resort');
    assert.ok(!links.privacy.includes('https://acme.example/gdpr-audit/'));
  });

  it('does not take a page that only mentions cookies or third parties for the cookie notice', () => {
    const html = `
      <a href="/case-studies/achieving-cookie-compliance/">Case study</a>
      <a href="/internal-audit/auditing-suppliers-and-third-parties">Auditing third parties</a>
      <a href="/cookies-policy">Cookies</a>
      <a href="/en-gb/cookies/">Cookies</a>
      <a href="/files/Acme-cookie-notice-2026.pdf">Download</a>`;
    assert.deepEqual(findPolicyLinks(html, 'https://acme.example/').cookies, [
      'https://acme.example/cookies-policy',
      'https://acme.example/en-gb/cookies/',
      'https://acme.example/files/Acme-cookie-notice-2026.pdf',
    ]);
  });

  it('returns empty lists when the page links no policy', () => {
    assert.deepEqual(findPolicyLinks('<a href="/pricing">Pricing</a>', 'https://acme.example/'), { privacy: [], policyLike: [], subprocessors: [], cookies: [] });
  });
});

describe('vendorsNamedIn', () => {
  it('finds vendors named by product', () => {
    const named = vendorsNamedIn('Payments are processed by Stripe. Emails are sent with Resend.');
    assert.ok(named.has('stripe'));
    assert.ok(named.has('resend'));
  });

  it('counts a vendor as named when the policy names its company', () => {
    const named = vendorsNamedIn('We use services from Google and host our servers with AWS.');
    assert.ok(named.has('google-analytics'));
    assert.ok(named.has('aws'));
  });

  it('ignores ordinary words that share a vendor name', () => {
    const named = vendorsNamedIn('We may resend the confirmation email. Our stripes are blue.');
    assert.ok(!named.has('resend'));
    assert.ok(!named.has('stripe'));
  });

  it('matches names that are written in lower case on purpose', () => {
    assert.ok(vendorsNamedIn('Our website is delivered through bunny.net.').has('bunny'));
    assert.ok(vendorsNamedIn('We use Bunny, a European CDN.').has('bunny'), 'without the domain ending');
    assert.ok(!vendorsNamedIn('A bunny ran across the road.').has('bunny'), 'but not the ordinary word');
  });

  it('needs the full name when the short form is an ordinary word', () => {
    const named = vendorsNamedIn('Customer data. Your mailbox. Fly to Berlin. Judge for yourself.');
    for (const id of ['customer-io', 'mailbox-org', 'flyio', 'judge-me']) assert.ok(!named.has(id), id);
    assert.ok(vendorsNamedIn('We send product emails with Customer.io.').has('customer-io'));
  });

  it('ignores names glued to a longer word', () => {
    assert.ok(!vendorsNamedIn('See our Stripedesign partners.').has('stripe'));
  });
});

describe('privacy policy in the report', () => {
  const vendors = [
    { id: 'stripe', name: 'Stripe', category: 'payments', region: 'us' },
    { id: 'groq', name: 'Groq', category: 'ai', region: 'us' },
  ];

  it('lists detected vendors that a readable policy does not name', () => {
    const policy = { status: 'read', url: 'https://acme.example/privacy', subprocessorsUrl: null, namedVendorIds: ['stripe'] };
    const report = buildReport({ target: 'acme.example', kind: 'domain', vendors, privacyPolicy: policy });
    assert.deepEqual(report.privacyPolicy.notNamedVendorIds, ['groq']);
  });

  it('leaves out vendors only seen through a DNS verification token', () => {
    const withLikely = [...vendors, { id: 'zoom', name: 'Zoom', category: 'communications', region: 'us', confidence: 'likely' }];
    const policy = { status: 'read', url: 'https://acme.example/privacy', subprocessorsUrl: null, namedVendorIds: ['stripe'] };
    const report = buildReport({ target: 'acme.example', kind: 'domain', vendors: withLikely, privacyPolicy: policy });
    assert.deepEqual(report.privacyPolicy.notNamedVendorIds, ['groq']);
  });

  it('never claims omissions when the policy text could not be read', () => {
    const policy = { status: 'unreadable', url: 'https://acme.example/privacy', subprocessorsUrl: null, namedVendorIds: [] };
    const report = buildReport({ target: 'acme.example', kind: 'domain', vendors, privacyPolicy: policy });
    assert.deepEqual(report.privacyPolicy.notNamedVendorIds, []);
  });

  it('is null for a repository scan', () => {
    assert.equal(buildReport({ target: '.', kind: 'repo', vendors }).privacyPolicy, null);
  });
});
