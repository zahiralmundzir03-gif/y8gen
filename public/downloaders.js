/* Yugen Nexus — TeraBox downloader adapter.
 * Browser-only adapters. Public requests use the configured AlwaysOnline relay first,
 * then fall back to direct transport. Credentialed/private requests always stay direct.
 */
(function () {
  "use strict";

  const PLATFORM_META = {
    terabox: { name: "TeraBox", hint: "terabox.com/share/...", icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="Logo TeraBox"><path d="M6.2 18.5a4.1 4.1 0 0 1 .1-8.2 6 6 0 0 1 11.5.8 3.8 3.8 0 0 1-.4 7.4H6.2Z"/><path d="M12 11.2v7m-2.8-2.6L12 18.4l2.8-2.8"/></svg>' }
  };

  const $ = (s, root) => (root || document).querySelector(s);
  const esc = (v) => String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function cleanUrl(value) {
    const source = String(value || "").trim();
    const raw = source.match(/(?:https?:\/\/)?(?:www\.)?[a-z0-9.-]+\.[a-z]{2,}(?:\/[^\s<>"]*)?/i);
    let candidate = (raw ? raw[0] : source).replace(/[),.;]+$/, "");
    if (/^[a-z][a-z0-9+.-]*:/i.test(candidate) && !/^https?:\/\//i.test(candidate)) throw new Error("Gunakan tautan HTTP atau HTTPS yang valid.");
    if (!/^https?:\/\//i.test(candidate)) candidate = "https://" + candidate;
    let parsed;
    try { parsed = new URL(candidate); } catch (_) { throw new Error("Gunakan tautan HTTP atau HTTPS yang valid."); }
    if (!/^https?:$/.test(parsed.protocol) || !parsed.hostname || parsed.username || parsed.password) throw new Error("Gunakan tautan HTTP atau HTTPS yang valid.");
    return parsed.href;
  }

  const PLATFORM_HOSTS = {
    terabox: ["terabox.com", "terabox.app", "teraboxlink.com", "1024tera.com", "1024terabox.com", "4funbox.com", "mirrobox.com", "nephobox.com", "freeterabox.com", "dubox.com"]
  };

  function assertPlatformHost(platform, url) {
    const host = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
    const allowed = PLATFORM_HOSTS[platform] || [];
    if (!allowed.some((domain) => host === domain || host.endsWith("." + domain))) {
      throw new Error("Tautan tidak cocok dengan " + (PLATFORM_META[platform] && PLATFORM_META[platform].name || "platform") + ". Periksa kembali domain URL.");
    }
  }

  function timeoutFetch(url, options, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs || 22000);
    return fetch(url, Object.assign({ credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer" }, options || {}, { signal: controller.signal }))
      .finally(() => clearTimeout(timer));
  }

  async function fetchText(url, options, label) {
    const original = Object.assign({}, options || {});
    const timeoutMs = Number(original.timeoutMs || 22000);
    delete original.timeoutMs;
    const method = String(original.method || "GET").toUpperCase();
    const headers = new Headers(original.headers || {});
    const body = original.body;
    const privateBody = (typeof FormData !== "undefined" && body instanceof FormData)
      || (typeof Blob !== "undefined" && body instanceof Blob)
      || (typeof File !== "undefined" && body instanceof File)
      || (typeof URLSearchParams !== "undefined" && body instanceof URLSearchParams && /(?:token|secret|password|email|magiclink|key)/i.test(String(body)))
      || (typeof body === "string" && /(?:["'{&,]\s*)?(?:access_token|refresh_token|client_secret|password|magiclink|email|api[_-]?key|token|secret|key)(?:["'}\s]*)[=:]/i.test(body));
    const privateHeaders = headers.has("authorization") || headers.has("cookie") || headers.has("proxy-authorization") || headers.has("x-api-key");
    const privateUrl = /[?&](?:access_token|refresh_token|client_secret|api[_-]?key|password|magiclink|token|key|sig|signature|x-amz-signature|x-goog-signature)=/i.test(String(url));
    const credentialed = original.credentials === "include" || original.credentials === "same-origin";
    const directOnly = privateBody || privateHeaders || privateUrl || credentialed;

    const readResponse = async (response, proxied) => {
      const bodyText = await response.text();
      if (!response.ok) throw new Error((label || "Request") + " HTTP " + response.status);
      return { data: bodyText, status: response.status, url: proxied ? url : (response.url || url), headers: response.headers, proxied: !!proxied, proxy: proxied ? "AlwaysOnline" : undefined };
    };

    if (!directOnly && window.YugenProxy && typeof window.YugenProxy.request === "function") {
      try {
        const response = await window.YugenProxy.request(url, original, Math.max(12000, timeoutMs));
        const proxyState = window.YugenProxy.state;
        if (proxyState) { proxyState.status = "online"; proxyState.lastCheck = Date.now(); proxyState.lastSuccess = Date.now(); proxyState.error = ""; }
        try { localStorage.setItem("yn_local_proxy_pool_v1", JSON.stringify(proxyState)); } catch (_) {}
        return await readResponse(response, true);
      } catch (proxyError) {
        const proxyState = window.YugenProxy.state;
        if (proxyState && proxyState.status !== "online") { proxyState.status = "offline"; proxyState.lastCheck = Date.now(); proxyState.error = String(proxyError.message || proxyError).slice(0, 110); }
        try { localStorage.setItem("yn_local_proxy_pool_v1", JSON.stringify(proxyState)); } catch (_) {}
        // A public relay is optional: retry the same public request without it.
        try {
          const response = await timeoutFetch(url, original, timeoutMs);
          return await readResponse(response, false);
        } catch (directError) {
          throw new Error((label || "Request") + " gagal melalui AlwaysOnline (" + (proxyError.message || "proxy tidak tersedia") + ") dan koneksi langsung (" + (directError.message || "network error") + ").");
        }
      }
    }

    try {
      const response = await timeoutFetch(url, original, timeoutMs);
      return await readResponse(response, false);
    } catch (error) {
      if (directOnly) throw new Error((label || "Request") + " gagal langsung: " + (error.message || "network/CORS error") + ". Request privat tidak diteruskan melalui proxy publik.");
      throw error;
    }
  }

  async function fetchJson(url, options, label) {
    const result = await fetchText(url, options, label);
    try { return JSON.parse(result.data); }
    catch (_) { throw new Error((label || "API") + " mengembalikan respons non-JSON."); }
  }

  function secureUrl(value) {
    if (!value) return "";
    const v = String(value).trim();
    if (v.startsWith("//")) return "https:" + v;
    return v.replace(/^http:\/\//i, "https://");
  }

  function result(title, downloads, extra) {
    const media = (downloads || []).filter((x) => x && x.url && /^https?:\/\//i.test(x.url));
    if (!media.length) throw new Error("Tidak ada media yang bisa diunduh dari tautan ini.");
    const supplied = extra && extra.thumbnail;
    const preview = supplied || media.find((x) => x.thumbnail)?.thumbnail || media.find((x) => /PHOTO|IMAGE/i.test(x.type || ""))?.url || "";
    const output = Object.assign({ title: title || "Media", downloads: media, thumbnail: preview }, extra || {});
    if (!output.thumbnail) output.thumbnail = preview;
    return output;
  }

  async function scrapeTeraBox(input) {
    const url = cleanUrl(input);
    const response = await fetchJson("https://sechno.com/api/terabox", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ url }), timeoutMs: 35000 }, "TeraBox resolver");
    if (!response || !response.success) {
      const message = response && response.error || "Gagal mengambil tautan TeraBox.";
      if (String(message).includes("105")) throw new Error("Link TeraBox tidak valid, kedaluwarsa, atau dihapus (errno 105).");
      throw new Error(message);
    }
    const files = Array.isArray(response.files) ? response.files.filter((f) => f && !f.isDir && (f.downloadUrl || f.streamUrl)) : [];
    if (!files.length) throw new Error("Tidak ada file yang dapat diunduh dalam folder berbagi ini.");
    const downloads = [];
    files.forEach((file, index) => {
      const label = files.length > 1 ? String(index + 1).padStart(2, "0") + ". " : "";
      const name = file.filename || "File " + (index + 1);
      const thumb = file.thumbUrl || file.thumbnail || file.thumbs && (file.thumbs.url3 || file.thumbs.url2 || file.thumbs.url1) || "";
      if (file.downloadUrl) downloads.push({ type: label + name, filename: name, size: file.sizeFormatted || "", url: secureUrl(file.downloadUrl), thumbnail: secureUrl(thumb) });
      else if (file.streamUrl) downloads.push({ type: label + name + " · Stream", filename: name, size: file.sizeFormatted || "", url: secureUrl(file.streamUrl), thumbnail: secureUrl(thumb) });
    });
    const firstThumb = files[0] && (files[0].thumbUrl || files[0].thumbnail || files[0].thumbs && (files[0].thumbs.url3 || files[0].thumbs.url2 || files[0].thumbs.url1)) || "";
    return result(response.title || files[0].filename || "TeraBox Shared Files", downloads, { thumbnail: secureUrl(firstThumb), totalFiles: files.length, sourceUrl: url, source: "TeraBox" });
  }

  const SCRAPERS = { terabox: scrapeTeraBox };

  async function scrape(platform, url) {
    const key = String(platform || "").toLowerCase();
    if (!SCRAPERS[key]) throw new Error("Platform downloader tidak dikenal.");
    const clean = cleanUrl(url);
    assertPlatformHost(key, clean);
    return SCRAPERS[key](clean);
  }

  function downloadItem(item) {
    const url = item && item.url;
    if (!url) return;
    const safeName = String(item.filename || item.type || "media").replace(/[\\/:*?"<>|]+/g, "_").slice(0, 100) || "media";
    const ext = /\.([a-z0-9]{2,5})(?:\?|$)/i.exec(url);
    const filename = safeName.includes(".") ? safeName : safeName + (ext ? "." + ext[1] : ".bin");
    timeoutFetch(url, {}, 28000).then((response) => {
      if (!response.ok) throw new Error("HTTP " + response.status);
      return response.blob();
    }).then((blob) => {
      if (!blob || !blob.size) throw new Error("File kosong.");
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a"); anchor.href = objectUrl; anchor.download = filename; document.body.appendChild(anchor); anchor.click(); anchor.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 12000);
    }).catch(() => {
      window.open(url, "_blank", "noopener,noreferrer");
      if (typeof window.toast === "function") window.toast("Browser membatasi unduhan langsung. Media dibuka di tab baru.", "info");
    });
  }

  function renderResult(root, data) {
    const box = document.createElement("section"); box.className = "yn-social-result";
    const thumb = data.thumbnail && /^https?:/i.test(data.thumbnail) ? '<img src="' + esc(data.thumbnail) + '" alt="Preview ' + esc(data.title) + '" loading="lazy">' : "";
    box.innerHTML = '<div class="yn-social-result-head">' + thumb + '<div class="yn-social-result-copy"><span class="yn-social-eyebrow">' + esc(data.source || "DOWNLOADER") + '</span><h4>' + esc(data.title || "Media ditemukan") + '</h4><p>' + esc(data.author || data.totalFiles && data.totalFiles + " file" || "Tautan media berhasil dibaca.") + '</p></div></div><div class="yn-social-download-list"></div><p class="yn-social-note">Tautan sementara dapat kedaluwarsa. Gunakan hanya konten yang boleh kamu simpan.</p>';
    const list = $(".yn-social-download-list", box);
    data.downloads.forEach((item, index) => {
      const row = document.createElement("div"); row.className = "yn-social-download-row";
      const label = document.createElement("div"); label.className = "yn-social-download-label";
      label.innerHTML = "<strong>" + esc(item.type || "Media " + (index + 1)) + "</strong>" + (item.size ? "<small>" + esc(item.size) + "</small>" : "");
      const actions = document.createElement("div"); actions.className = "yn-social-download-actions";
      const download = document.createElement("button"); download.type = "button"; download.className = "yn-social-download-btn"; download.textContent = "Unduh"; download.addEventListener("click", () => downloadItem(item));
      const copy = document.createElement("button"); copy.type = "button"; copy.className = "yn-social-copy-btn"; copy.textContent = "Salin URL"; copy.addEventListener("click", async () => { try { await navigator.clipboard.writeText(item.url); if (typeof window.toast === "function") window.toast("URL disalin.", "success"); } catch (_) { if (typeof window.toast === "function") window.toast("Gagal menyalin URL.", "error"); } });
      actions.append(download, copy); row.append(label, actions); list.appendChild(row);
    });
    root.appendChild(box);
  }

  function render(root) {
    const meta = PLATFORM_META.terabox;
    root.innerHTML = "";
    const panel = document.createElement("div"); panel.className = "yn-social-downloader yn-social-downloader-single";
    panel.innerHTML = '<div class="yn-social-intro"><span class="yn-social-hero-mark" aria-hidden="true">' + meta.icon + '</span>'
      + '<span class="yn-social-eyebrow">PLATFORM DOWNLOADER</span><h3>' + esc(meta.name) + ' Downloader</h3>'
      + '<p>Tempel tautan publik ' + esc(meta.name) + '. Metadata, format media, dan tautan unduhan akan ditampilkan setelah berhasil dibaca.</p></div>'
      + '<label class="yn-social-field-label" for="yn-social-url">URL media</label>'
      + '<div class="yn-social-input-wrap"><input id="yn-social-url" type="url" inputmode="url" autocomplete="url" placeholder="Tempel tautan ' + esc(meta.hint) + '" aria-describedby="yn-social-status"><button id="yn-social-run" type="button">Ambil Media</button></div>'
      + '<div id="yn-social-status" class="yn-social-status" role="status" aria-live="polite">' + esc(meta.name) + ' siap. Tempel tautannya untuk memulai.</div>'
      + '<div id="yn-social-output"></div>';
    root.appendChild(panel);
    const urlInput = $("#yn-social-url", panel);
    const runButton = $("#yn-social-run", panel);
    const status = $("#yn-social-status", panel);
    const output = $("#yn-social-output", panel);
    async function run() {
      const value = urlInput.value.trim();
      if (!value) { status.classList.remove("error"); status.textContent = "Masukkan URL terlebih dahulu."; urlInput.focus(); return; }
      runButton.disabled = true; runButton.textContent = "Memproses…"; status.classList.remove("error"); status.textContent = "Mengambil metadata dan tautan media…"; output.innerHTML = "";
      try {
        const data = await scrape("terabox", value);
        renderResult(output, data);
        status.textContent = data.downloads.length + " media ditemukan dari " + meta.name + (data.sourceUrl ? " · Sumber terdeteksi" : "");
      } catch (error) {
        status.textContent = error && error.message || "Gagal membaca tautan.";
        status.classList.add("error");
      } finally {
        runButton.disabled = false; runButton.textContent = "Ambil Media";
      }
    }
    runButton.addEventListener("click", run);
    urlInput.addEventListener("keydown", (event) => { if (event.key === "Enter") run(); });
  }

  window.YugenDownloaders = { scrape, render, platforms: Object.keys(PLATFORM_META), meta: PLATFORM_META };
})();
