const fs = require('fs');
const vm = require('vm');
const assert = require('assert');

const html = fs.readFileSync('public/index.html', 'utf8');
const proxyStart = html.indexOf('const PROXY_STORAGE_KEY = "yn_local_proxy_pool_v1";');
const proxyEndMarker = 'window.YugenProxy={config:PROXY_CONFIG,state:proxyState,entries:PROXY_PRESETS,getEntries:allProxyEntries,buildURL:buildPoolURL,open:openViaPool,openManager:openProxyManager,closeManager:closeProxyManager,fetch:proxyPoolFetch,check:checkProxyEntry,render:renderProxyManager,saveEndpoint:saveProxyEndpoint,request:rawProxyRequest};';
const proxyEnd = html.indexOf(proxyEndMarker, proxyStart);
const networkStart = html.indexOf('function directFetchWithTimeout(');
const networkEnd = html.indexOf('// Shared transport:', networkStart);
if (proxyStart < 0 || proxyEnd < 0 || networkStart < 0 || networkEnd < 0) throw new Error('Could not locate AlwaysOnline implementation in index.html');

const proxySource = html.slice(proxyStart, proxyEnd + proxyEndMarker.length);
// Routing logic is tested with the user's proxy switched on; the shipped default is OFF.
const proxySourceForTest = proxySource.replace('let proxyState=loadProxyState();', 'let proxyState=loadProxyState(); proxyState.enabled=true;');
const networkSource = html.slice(networkStart, networkEnd);
const sandbox = {
  URL, URLSearchParams, Headers, AbortController, Blob, FormData, File,
  setTimeout, clearTimeout,
  localStorage: { getItem() { return null; }, setItem() {} },
  location: { href: 'https://yugen.example/', origin: 'https://yugen.example' },
  fetch: async () => { throw new Error('unexpected raw fetch'); },
  window: {},
  document: {},
  console
};
sandbox.window.window = sandbox.window;
const source = `${proxySourceForTest}\n${networkSource}\n` + `
globalThis.__test = {
  buildPoolURL,
  requestHasSecrets,
  shouldBypassPublicProxy,
  rawProxyRequest,
  setProxyRequest(fn) { window.YugenProxy.request = fn; },
  getProxyState() { return window.YugenProxy.state; },
  fetchWithTimeout
};`;
vm.runInNewContext(source, sandbox, { filename: 'alwaysonline-route-test.js' });

function response(status = 200) {
  return { ok: status >= 200 && status < 300, status, headers: { get() { return 'application/json'; } }, async json() { return { ok: true }; } };
}

async function main() {
  const api = sandbox.__test;
  const routed = api.buildPoolURL(null, 'https://api.example.test/v1/item?q=2');
  assert.strictEqual(routed, 'https://winter-rice-db7f.zillvoldigoard90.workers.dev/api.example.test/v1/item?q=2');
  console.log('PASS AlwaysOnline uses the expected host/path relay URL format');

  assert.strictEqual(api.shouldBypassPublicProxy('https://api.example.test/data', { headers: { Authorization: 'Bearer secret' } }), true);
  assert.strictEqual(api.shouldBypassPublicProxy('https://api.example.test/data?access_token=secret', {}), true);
  assert.strictEqual(api.requestHasSecrets({ body: JSON.stringify({ email: 'private@example.test' }) }), true);
  assert.strictEqual(api.requestHasSecrets({ body: JSON.stringify({ key: 'ephemeral' }) }), true);
  assert.strictEqual(api.shouldBypassPublicProxy('https://yugen.example/api/data', {}), true);
  console.log('PASS authorization, token URLs, private payloads and same-origin routes bypass public proxy');

  let captured;
  sandbox.fetch = async (url, options) => { captured = { url, options }; return response(200); };
  await api.rawProxyRequest('https://api.example.test/upload-metadata', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ public: true })
  }, 1000);
  assert.strictEqual(captured.url, 'https://winter-rice-db7f.zillvoldigoard90.workers.dev/api.example.test/upload-metadata');
  assert.strictEqual(captured.options.method, 'POST');
  assert.strictEqual(captured.options.credentials, 'omit');
  assert.strictEqual(captured.options.body, JSON.stringify({ public: true }));
  console.log('PASS public POST method/body are preserved and credentials are omitted');

  let proxyCalls = 0;
  let directCalls = 0;
  api.setProxyRequest(async () => { proxyCalls++; return response(200); });
  sandbox.fetch = async () => { directCalls++; return response(200); };
  await api.fetchWithTimeout('https://public.example.test/v1', {}, 1000, 'proxy-first');
  assert.strictEqual(proxyCalls, 1);
  assert.strictEqual(directCalls, 0);
  console.log('PASS public requests try AlwaysOnline before direct transport');

  proxyCalls = 0; directCalls = 0;
  api.setProxyRequest(async () => { proxyCalls++; throw new Error('relay unavailable'); });
  sandbox.fetch = async () => { directCalls++; return response(200); };
  await api.fetchWithTimeout('https://public.example.test/v1', {}, 1000, 'fallback');
  assert.strictEqual(proxyCalls, 1);
  assert.strictEqual(directCalls, 1);
  console.log('PASS direct fallback runs after an AlwaysOnline network failure');

  proxyCalls = 0; directCalls = 0;
  api.setProxyRequest(async () => { proxyCalls++; return response(200); });
  sandbox.fetch = async () => { directCalls++; return response(200); };
  await api.fetchWithTimeout('https://public.example.test/v1', { headers: { Authorization: 'Bearer secret' } }, 1000, 'private');
  assert.strictEqual(proxyCalls, 0);
  assert.strictEqual(directCalls, 1);
  console.log('PASS credential-bearing requests use direct transport only');

  console.log('All AlwaysOnline proxy route tests passed.');
}

main().catch((error) => { console.error('FAIL AlwaysOnline proxy tests:', error); process.exitCode = 1; });
