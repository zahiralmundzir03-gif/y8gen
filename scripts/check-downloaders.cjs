const fs = require('fs');
const vm = require('vm');
const assert = require('assert');

const moduleSource = fs.readFileSync('public/downloaders.js', 'utf8');
let fakeFetch;
let activeThreadHtml = '';
const fakeDocument = {
  createElement() { return { style: {}, setAttribute() {}, appendChild() {}, remove() {}, click() {} }; },
  querySelector() { return null; },
  querySelectorAll() { return []; },
  body: { appendChild() {} }
};

function attrNode(values, text) {
  return {
    textContent: text || '',
    value: values.value || '',
    name: values.name || '',
    type: values.type || '',
    getAttribute(name) { return values[name] == null ? null : String(values[name]); }
  };
}
class TestDOMParser {
  parseFromString(html) {
    const source = String(html || '');
    return {
      documentElement: { dataset: {} },
      querySelector(selector) {
        if (selector === 'meta[name="csrf-token"]' || selector === 'input[name="_token"]') return null;
        return null;
      },
      querySelectorAll(selector) {
        if (/form\[name="submitapurl"\]/.test(selector) && source.includes('submitapurl')) {
          const data = source.match(/data-value="([^"]+)"/);
          const payload = data ? decodeURIComponent(data[1]) : '';
          const input = attrNode({ name: 'data', value: payload });
          return [{ querySelectorAll(sel) { return sel === 'input' ? [input] : []; } }];
        }
        if (/a\[href/.test(selector)) {
          const out = [];
          for (const match of source.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([^<]*)/gi)) {
            out.push(attrNode({ href: match[1] }, match[2]));
          }
          return out;
        }
        return [];
      }
    };
  }
}

function makeResponse(body, url, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    url,
    headers: { get() { return null; } },
    async text() { return typeof body === 'string' ? body : JSON.stringify(body); }
  };
}

const proxyState = { enabled: true, status: 'unknown', cursor: 0, entries: [{ id: 'fixture-proxy', enabled: true, status: 'unknown' }] };
const sandbox = {
  console,
  URL,
  URLSearchParams,
  Headers,
  Blob,
  FormData,
  File,
  AbortController,
  DOMParser: TestDOMParser,
  atob: (value) => Buffer.from(value, 'base64').toString('binary'),
  btoa: (value) => Buffer.from(value, 'binary').toString('base64'),
  setTimeout,
  clearTimeout,
  fetch: (...args) => fakeFetch(...args),
  localStorage: { setItem() {}, getItem() { return null; } },
  document: fakeDocument,
  navigator: { clipboard: { async writeText() {} } },
  window: {
    toast() {},
    YugenProxy: {
      config: { enabled: true }, state: proxyState,
      getEntries() { return [{ id: 'fixture-proxy', name: 'Fixture Proxy', base: 'https://proxy.fixture/?url=', format: 'query', enabled: true }]; },
      buildURL(entry, target) { return entry.base + encodeURIComponent(target); },
      async request(target, options) { return fakeFetch(target, Object.assign({}, options || {}, { __viaProxy: true })); }
    }
  }
};
sandbox.window.window = sandbox.window;
vm.runInNewContext(moduleSource, sandbox, { filename: 'downloaders.js' });
const api = sandbox.window.YugenDownloaders;

async function main() {
  assert.deepStrictEqual(Array.from(api.platforms), ['terabox']);
  assert(api.platforms.every((key) => api.meta[key] && api.meta[key].icon.includes('<svg')), 'TeraBox must have an inline SVG mark');
  assert(api.platforms.every((key) => api.meta[key].name && api.meta[key].hint && /aria-label=/.test(api.meta[key].icon) && /stroke=\"currentColor\"/.test(api.meta[key].icon)), 'TeraBox mark must be labelled, monochrome, and have a URL hint');
  console.log('PASS TeraBox adapter registered with a labelled monochrome SVG mark');

  await assert.rejects(() => api.scrape('not-a-platform', 'https://example.com'), /tidak dikenal/);
  console.log('PASS unknown platform rejected');
  for (const removed of ['rednote', 'twitter', 'bilibili', 'douyin', 'threads', 'applemusic', 'bandcamp']) {
    await assert.rejects(() => api.scrape(removed, 'https://example.com/x'), /tidak dikenal/);
  }
  console.log('PASS removed multi-platform adapters are no longer reachable');
  await assert.rejects(() => api.scrape('terabox', 'javascript:alert(1)'), /HTTP atau HTTPS/);
  console.log('PASS URL protocol validation');
  await assert.rejects(() => api.scrape('terabox', 'https://example.org/s/fixture'), /tidak cocok/);
  console.log('PASS TeraBox host allowlist rejects unrelated domains');

  const teraboxHosts = ['https://www.terabox.com/s/fixture', 'https://dubox.com/s/fixture'];
  fakeFetch = async (url) => makeResponse({ success: true, title: 'TeraBox fixture', files: [{ filename: 'fixture.zip', downloadUrl: 'https://cdn.fixture/file.zip', sizeFormatted: '1 MB' }] }, url);
  for (const target of teraboxHosts) {
    const output = await api.scrape('terabox', target);
    assert(output && Array.isArray(output.downloads) && output.downloads.length === 1, 'TeraBox should return one media item for ' + target);
    assert(output.downloads.every((entry) => /^https?:\/\//i.test(entry.url)), 'TeraBox must return HTTP(S) media URLs');
  }
  console.log('PASS TeraBox fixture parse (terabox.com and dubox.com)');

  fakeFetch = async (url) => makeResponse({ success: true, title: 'Folder fixture', files: [{ filename: 'folder', isDir: true, downloadUrl: 'https://cdn.fixture/dir' }] }, url);
  await assert.rejects(() => api.scrape('terabox', 'https://www.terabox.com/s/folder'), /Tidak ada file/);
  console.log('PASS TeraBox folder-only response is reported clearly');

  fakeFetch = async (url) => makeResponse({ success: false, error: 'errno 105' }, url);
  await assert.rejects(() => api.scrape('terabox', 'https://www.terabox.com/s/expired'), /errno 105/);
  console.log('PASS TeraBox expired-link error is surfaced');

  // Public requests use the AlwaysOnline-compatible relay first.
  proxyState.cursor = 0;
  proxyState.entries[0].status = 'unknown';
  fakeFetch = async (url, options) => {
    if (options && options.__viaProxy) return makeResponse({ success: true, title: 'Proxied fixture', files: [{ filename: 'proxied.zip', downloadUrl: 'https://cdn.fixture/proxied.zip' }] }, url);
    throw new Error('simulated direct CORS failure');
  };
  const proxied = await api.scrape('terabox', 'https://www.terabox.com/s/proxied');
  assert(proxied.downloads.length === 1, 'proxy path should return one media item');
  assert(proxyState.status === 'online' || proxyState.entries[0].status === 'online', 'proxy status should be updated');
  console.log('PASS public Downloader requests use the AlwaysOnline-compatible relay with direct fallback');

  console.log('All TeraBox downloader contract tests passed (fixtures only; no live third-party requests).');
}

main().catch((error) => { console.error('FAIL downloader contract tests:', error); process.exitCode = 1; });
