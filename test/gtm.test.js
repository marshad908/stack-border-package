import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { containerIds, containerData, containerSignals } from '../src/gtm.js';
import { detectFromSignals } from '../src/report.js';

// A cut-down gtm.js: Google's wrapper, the container's `data` object and runtime code that mentions
// Google domains on its own (as every real container does).
const CONTAINER = `// Copyright 2012 Google Inc. All rights reserved.
(function(){
var data = {
"resource": {
  "version":"12",
  "macros":[{"function":"__c","vtp_value":"G-ABC123"}],
  "tags":[
    {"function":"__googtag","vtp_tagId":"G-ABC123","tag_id":1},
    {"function":"__googtag","vtp_tagId":"AW-555","tag_id":2},
    {"function":"__baut","vtp_tagId":"1234","tag_id":3},
    {"function":"__bzi","vtp_id":"99","tag_id":4},
    {"function":"__paused","vtp_originalTagType":"html","tag_id":5},
    {"function":"__html","vtp_html":"<script src=\\"https://static.hotjar.com/c/hotjar-1.js\\"></script><a href=\\"https://www.facebook.com/acme\\">Follow us</a>","tag_id":6},
    {"function":"__html","vtp_html":"<script>!function(w,d){var t=d.createElement(\\"script\\");t.src=\\"https://www.redditstatic.com/ads/pixel.js\\";}(window,document);</script>","tag_id":8},
    {"function":"__cvt_123","tag_id":7}
  ]
},
"permissions":{"__cvt_123":{"inject_script":{"urls":["https://consent.cookiebot.com/*"]},"send_pixel":{"urls":["https://*.example-pixel.io/*"]}}},
"runtime":[]
};
var s = "https://www.googleadservices.com/pagead/conversion.js https://cdn.segment.com/x.js {";
})();`;

describe('Google Tag Manager', () => {
  it('finds container IDs in a page', () => {
    assert.deepEqual(containerIds(`<script>(function(w,d,s,l,i){})(window,document,'script','dataLayer','GTM-AB12CD');</script> GTM-AB12CD gtm-lower`), ['GTM-AB12CD']);
  });

  it('reads only the configuration, not the runtime code around it', () => {
    const data = containerData(CONTAINER);
    assert.equal(data.resource.tags.length, 8);
    const signals = containerSignals(data, 'GTM-AB12CD');
    const rows = detectFromSignals({ tagManagerTags: signals.tags, hosts: signals.hosts, sourceUrls: signals.urls });
    const ids = new Set(rows.map((v) => v.id));
    for (const id of ['google-analytics', 'google-ads', 'microsoft-ads', 'linkedin-insight', 'hotjar', 'cookiebot', 'reddit-pixel']) assert.ok(ids.has(id), id);
    assert.ok(rows.find((v) => v.id === 'reddit-pixel').evidence.every((e) => e.source === 'Google Tag Manager'), 'URLs in custom HTML are credited to the container');
    assert.ok(!ids.has('segment'), 'runtime strings are not tags');
    assert.ok(!ids.has('meta-pixel'), 'a plain link is not a data flow');
    assert.deepEqual(signals.hosts.map((h) => h.host).sort(), ['consent.cookiebot.com', 'example-pixel.io', 'static.hotjar.com', 'www.redditstatic.com']);
  });

  it('skips paused tags and credits the container as evidence', () => {
    const signals = containerSignals(containerData(CONTAINER), 'GTM-AB12CD');
    assert.ok(signals.tags.every((t) => t.value.startsWith('GTM-AB12CD: ')));
    const row = detectFromSignals({ tagManagerTags: signals.tags }).find((v) => v.id === 'google-ads');
    assert.equal(row.confidence, 'confirmed');
    assert.ok(row.evidence.some((e) => e.source === 'Google Tag Manager' && /AW-555/.test(e.value)));
  });

  it('returns null for a file that is not a container', () => {
    assert.equal(containerData('<html>Not found</html>'), null);
  });
});
