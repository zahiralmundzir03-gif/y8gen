const fs = require('fs');
const vm = require('vm');
const html = fs.readFileSync('public/index.html', 'utf8');
const downloaderSource = fs.readFileSync('public/downloaders.js', 'utf8');
const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map(x => x[1]).filter(x => x.trim());
let failed = 0;
function pass(message) { console.log(`PASS ${message}`); }
function fail(message) { failed++; console.error(`FAIL ${message}`); }

scripts.forEach((src, i) => {
  try { new vm.Script(src, { filename: `inline-${i + 1}.js` }); pass(`inline script ${i + 1} syntax`); }
  catch (e) { fail(`inline script ${i + 1} syntax: ${e.message}`); }
});

const embeddedDownloader = html.match(/<script\b[^>]*>([\s\S]*?window\.YugenDownloaders\s*=\s*\{[\s\S]*?)<\/script>/i);
if (!embeddedDownloader || !embeddedDownloader[1].includes(downloaderSource.trim()) || !embeddedDownloader[1].includes('PLATFORM DOWNLOADER') || !embeddedDownloader[1].includes('function render')) fail('Downloader Hub is not embedded or differs from public/downloaders.js');
else pass('Downloader Hub JavaScript is embedded directly in index.html');
if (/<script\s+src=["']downloaders\.js["']/i.test(html)) fail('index.html still depends on external downloaders.js');
else pass('index.html has no external downloader script dependency');

const staticHtml = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '').replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
const ids = [...staticHtml.matchAll(/\bid\s*=\s*(["'])(.*?)\1/gi)].map(m => m[2]);
const seen = new Set();
const duplicates = new Set();
for (const id of ids) { if (seen.has(id)) duplicates.add(id); seen.add(id); }
if (duplicates.size) fail(`duplicate static IDs: ${[...duplicates].join(', ')}`);
else pass(`static HTML IDs (${ids.length} unique)`);

if (!/<title>Yūgen Nexus v26\.2 Sakura Edition — by Zill<\/title>/i.test(html) || !html.includes('v26.2.0')) fail('v26.1 Sakura title/version missing');
else pass('v26.2 Sakura title/version');

const pages = [...html.matchAll(/<section\b[^>]*class="[^"]*\byn-page\b[^"]*"[^>]*data-page="([^"]+)"/g)].map(m => m[1]);
const tabs = [...html.matchAll(/<button\b[^>]*data-glaze-tab="([^"]+)"/g)].map(m => m[1]);
const expected = ['home', 'tools', 'music', 'profile', 'settings'];
if (JSON.stringify(pages) !== JSON.stringify(expected)) fail(`expected five dedicated pages in order; found ${pages.join(', ')}`);
else pass('five dedicated page views');
if (JSON.stringify(tabs) !== JSON.stringify(expected)) fail(`navbar does not map one-to-one to pages; found ${tabs.join(', ')}`);
else pass('navbar has five independent page destinations');
if (!html.includes('window.YugenNavigate = showPage') || !html.includes('section.hidden = !active')) fail('dedicated page routing logic missing');
else pass('page routing toggles independent views (not scroll sections)');
const initBlock = html.match(/async function initApp\(\) \{[\s\S]*?\n\}\s*\n\n\/\* UI wiring \*\//);
if (!initBlock || !/AuthUI\.show\(\{\s*forced:\s*false\s*\}\)/.test(initBlock[0]) || /forced:\s*true/.test(initBlock[0])) fail('portfolio landing must remain accessible without forced login');
else pass('public portfolio landing; account features remain available');
if (/<aside\b[^>]*class=["'][^"']*yn-sidebar/i.test(staticHtml) || /<div\b[^>]*class=["'][^"']*yn-sidebar/i.test(staticHtml)) fail('sidebar markup still exists');
else pass('sidebar markup removed');

const settingsMatch = html.match(/<section class="yn-page"[^>]*data-page="settings"[\s\S]*?<\/section>\s*<\/section>/);
const settingsMarkup = settingsMatch ? settingsMatch[0] : '';
const modeButtons = [...settingsMarkup.matchAll(/<button\b[^>]*data-ios-mode-btn="(light|dark)"/g)].map(m => m[1]);
if (JSON.stringify(modeButtons) !== JSON.stringify(['light', 'dark'])) fail(`settings must contain only Light/Dark controls; found ${modeButtons.join(', ')}`);
else pass('settings contains only Light Mode and Dark Mode');

const description = "Hello everyone, I'm Zill, the developer of this website. My hobbies are using my phone and programming. I created this website to make things easier for you all. Thank you.";
if (!html.includes('<h1 id="yn-home-title">Zill</h1>') || !html.includes(description) || !html.includes('class="yn-portfolio-avatar"')) fail('Zill portfolio profile or exact description missing');
else pass('Zill circular portfolio profile and description');
if (!html.includes('https://whatsapp.com/channel/0029Vb9DnuXBFLgbxwwAnm19') || !html.includes('https://www.tiktok.com/@renzz_669') || !html.includes('class="yn-social-links"')) fail('WhatsApp or TikTok social link missing');
else pass('WhatsApp Channel and TikTok social icons/links');
if (!html.includes('class="yn-sakura-layer"') || !html.includes('@keyframes ynSakuraFall') || !html.includes('--bg:#F6EFE4')) fail('cream/sakura visual system missing');
else pass('cream palette and lightweight sakura motion');

if (!html.includes('const YugenLocalBackup') || !html.includes('yn-local-backup-export') || !html.includes('yn-local-backup-import')) fail('local backup/restore controls are missing');
else pass('local database backup/restore wiring retained');
if (!html.includes('path: "/api/pin"') || !html.includes('buildURL("pinterestDownload", {url:u})')) fail('Pinterest API is not using NexaDev /api/pin');
else pass('Pinterest NexaDev API wiring retained');
if (/cdn\.simpleicons\.org/.test(html) || /yn-brand-logo/.test(html)) fail('external brand-logo assets remain');
else pass('embedded brand/logo asset policy');
if (!html.includes('function setModalLoading(on)') || !html.includes('yn-task-progress-fill') || !html.includes('Persentase merupakan estimasi tahap proses')) fail('shared estimated progress UI is missing');
else pass('shared estimated progress UI retained');
if (!html.includes('function createMediaPreviewGrid') || !html.includes('function renderPinterestLinkPreview') || !html.includes('createMediaPreviewGrid(res.links,"Pinterest")')) fail('Pinterest media preview UI is missing');
else pass('Pinterest live link and media preview UI retained');

const proxySection = html.match(/const PROXY_PRESETS\s*=\s*\[([\s\S]*?)\n\];/);
const proxyCount = proxySection ? [...proxySection[1].matchAll(/\{\s*id\s*:/g)].length : 0;
if (proxyCount !== 1 || !proxySection || !proxySection[1].includes('id: "alwaysonline"')) fail(`expected one AlwaysOnline proxy preset, found ${proxyCount}`);
else pass('one AlwaysOnline proxy preset configured');
if (!html.includes('mode: "alwaysonline-first"') || !html.includes('directFallback: true') || !html.includes('function rawProxyRequest')) fail('AlwaysOnline-first routing or direct fallback is missing');
else pass('public API traffic uses AlwaysOnline-first routing with direct fallback');
if (!html.includes('requestHasSecrets') || !html.includes('routeOptions.proxy===false') && !html.includes('routeOptions.proxy === false')) fail('credential/private-request bypass safeguards are missing');
else pass('credential and private-data requests bypass the public proxy');
if (!html.includes('id="yn-proxy-endpoint"') || !html.includes('id="yn-proxy-save"') || !html.includes('checkProxyEntry(')) fail('AlwaysOnline endpoint editor or live connection test is missing');
else pass('AlwaysOnline endpoint editor and connection test wired');
if (html.includes('Multi-Platform Downloader') || html.includes('function renderSocialDownloader(root)')) fail('Multi-Platform Downloader hub should be removed');
else pass('Multi-Platform Downloader hub removed');

const removedDownloaderIds = ['rednote-downloader','twitter-downloader','bilibili-downloader','douyin-downloader','threads-downloader','apple-music-downloader','bandcamp-downloader'];
if (removedDownloaderIds.some(id => html.includes('"' + id + '"')) || !html.includes('id: "terabox-downloader"')) fail('only the TeraBox standalone downloader should remain');
else pass('only TeraBox remains as a standalone platform downloader');
if (!html.includes('const SOCIAL_PLATFORM_TOOLS') || !html.includes('window.YugenDownloaders.render(root, { platform: platform })')) fail('TeraBox downloader is not registered in the tools catalogue');
else pass('TeraBox downloader registered in the tools catalogue');
if (!downloaderSource.includes('yn-social-hero-mark') || !downloaderSource.includes('PLATFORM DOWNLOADER') || !downloaderSource.includes('assertPlatformHost')) fail('platform-specific downloader identity is missing');
else pass('platform-specific downloader identity is retained');
if (!html.includes('id=\"yn-tools-search\"') || !html.includes('function ynScoreText') || !html.includes('id=\"yn-tools-empty\"')) fail('tools search/empty state is missing');
else pass('tools page search with ranked matching and empty state wired');
if (!html.includes('ArrowDown') || !html.includes('function setCmdActive') || !html.includes('ynGetRecent()')) fail('command center keyboard navigation or recent tools missing');
else pass('command center keyboard navigation and recent tools wired');


if (!scripts.length) fail('no inline scripts found');
if (failed) process.exit(1);
console.log(`All static checks passed. Checked ${scripts.length} inline scripts.`);
