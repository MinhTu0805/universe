(async () => {
  const HOST_ID = 'svg-extractor-host';
  const prev = document.getElementById(HOST_ID);
  if (prev) { prev.remove(); document.documentElement.style.overflow = ''; return; }

  const NS = 'http://www.w3.org/2000/svg';
  const XLINK = 'http://www.w3.org/1999/xlink';
  const SHAPES = new Set(['path', 'circle', 'rect', 'ellipse', 'line', 'polyline', 'polygon', 'text']);
  const KIND = { inline: 'Nhúng', img: 'Hình ảnh', bg: 'Nền CSS', sprite: 'Sprite' };
  const ser = new XMLSerializer();

  const ICONS = {
    close: 'M6 6l12 12M18 6L6 18',
    check: 'M5 12.5l4.5 4.5L19 7.5',
    copy: 'M9 9h10v10H9z M5 15V5h10',
    download: 'M12 4v11m0 0l-4.5-4.5M12 15l4.5-4.5M5 20h14',
    share: 'M12 15V4m0 0L8 8m4-4l4 4M6 11v8h12v-8',
    image: 'M4 5h16v14H4z M4 16l5-5 4 4 3-3 4 4',
    link: 'M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1',
    zip: 'M5 4h14v16H5z M12 4v6 M10 13h4v3h-4z'
  };
  const ico = n => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${ICONS[n]}"/></svg>`;

  const h = (t, p = {}, ...c) => {
    const e = document.createElement(t);
    for (const k in p) {
      const v = p[k];
      if (k === 'class') e.className = v;
      else if (k === 'html') e.innerHTML = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
    }
    c.flat().forEach(x => x != null && e.append(x.nodeType ? x : document.createTextNode(x)));
    return e;
  };

  const dataUri = s => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(s);
  const fmtBytes = n => n < 1024 ? n + ' B' : (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB';
  const slug = s => (String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'svg').slice(0, 48);
  const round = n => Math.round(n * 100) / 100;
  const ANIM_RE = /<animate|<animateTransform|<animateMotion|<set\s|@keyframes|animation(-name)?\s*:/i;

  /* ---------- Chữ ký để lọc trùng ---------- */
  const GEOM = ['d', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'width', 'height', 'points', 'x1', 'y1', 'x2', 'y2',
    'transform', 'viewBox', 'values', 'from', 'to', 'dur', 'attributeName', 'type'];
  function signature(code) {
    try {
      const doc = new DOMParser().parseFromString(code, 'image/svg+xml');
      const r = doc.documentElement;
      if (r.localName !== 'svg' || doc.querySelector('parsererror')) return null;
      const out = [];
      const walk = e => {
        out.push(e.localName);
        for (const a of GEOM) {
          if (e === r && (a === 'width' || a === 'height')) continue; // cùng icon khác cỡ vẫn là trùng
          const v = e.getAttribute(a);
          if (v != null) out.push(a + '=' + v.replace(/\s+/g, ' ').trim());
        }
        if (e.localName === 'text') out.push(e.textContent.replace(/\s+/g, ' ').trim());
        [...e.children].forEach(walk);
      };
      walk(r);
      return out.join('|');
    } catch { return null; }
  }

  /* ---------- Thu thập ---------- */
  const items = [];
  const seen = new Set();
  const sigMap = new Map();
  const counters = { inline: 0, img: 0, bg: 0, sprite: 0 };
  const extCache = new Map();

  function parseDims(code) {
    try {
      const doc = new DOMParser().parseFromString(code, 'image/svg+xml');
      const r = doc.documentElement;
      if (r.localName !== 'svg' || doc.querySelector('parsererror')) return null;
      const vb = (r.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number);
      if (vb.length === 4 && vb[2] > 0 && vb[3] > 0) return { w: round(vb[2]), h: round(vb[3]) };
      const w = parseFloat(r.getAttribute('width')), hh = parseFloat(r.getAttribute('height'));
      return w > 0 && hh > 0 ? { w, h: hh } : {};
    } catch { return null; }
  }

  function add(it) {
    const key = it.code || it.url;
    if (!key || seen.has(key)) return;
    if (it.code) {
      const d = parseDims(it.code);
      if (d === null) return;
      Object.assign(it, d);
      if (it.anim == null) it.anim = ANIM_RE.test(it.code);
    }
    seen.add(key);
    it.id = items.length;
    it.uri = it.code ? dataUri(it.code) : it.url;
    const sig = it.code ? (signature(it.code) || it.code) + (it.anim ? '#anim' : '') : 'url:' + it.url;
    const first = sigMap.get(sig);
    if (first) { it.dupOf = first.id; first.dups = (first.dups || 0) + 1; }
    else sigMap.set(sig, it);
    items.push(it);
  }

  /* ---------- CSS hiệu ứng từ trang ---------- */
  const KEEP = /^(animation|transition|transform|stroke-dash|offset|opacity$)/;
  let cssDb = null;
  function buildCssDb() {
    const rules = [], kf = new Map();
    const walk = list => {
      for (const r of list) {
        if (r.type === 1) {
          const st = r.style;
          let decl = '';
          for (let k = 0; k < st.length; k++) {
            const p = st[k];
            if (KEEP.test(p)) decl += `${p}:${st.getPropertyValue(p)}${st.getPropertyPriority(p) ? '!important' : ''};`;
          }
          if (decl) rules.push({ sel: r.selectorText, decl });
        } else if (r.type === 7) {
          kf.set(r.name, r.cssText);
        } else if (r.type === 4) {
          try { if (matchMedia(r.media.mediaText).matches) walk(r.cssRules); } catch {}
        } else if (r.type === 12) {
          try { if (CSS.supports(r.conditionText)) walk(r.cssRules); } catch {}
        }
      }
    };
    for (const sh of document.styleSheets) {
      let list;
      try { list = sh.cssRules; } catch { continue; }
      if (sh.ownerNode && sh.ownerNode.closest && sh.ownerNode.closest('svg')) continue;
      walk(list);
    }
    cssDb = { rules, kf };
  }

  function fixRefs(root) {
    let defs = null;
    for (let pass = 0; pass < 3; pass++) {
      const s = ser.serializeToString(root);
      const ids = new Set();
      for (const m of s.matchAll(/url\(\s*['"]?#([^)'"\s]+)/g)) ids.add(m[1]);
      for (const m of s.matchAll(/href=["']#([^"']+)/g)) ids.add(m[1]);
      const have = new Set([...root.querySelectorAll('[id]')].map(e => e.id));
      let added = false;
      ids.forEach(id => {
        if (have.has(id)) return;
        const t = document.getElementById(id);
        if (!t) return;
        defs = defs || root.insertBefore(document.createElementNS(NS, 'defs'), root.firstChild);
        defs.appendChild(t.cloneNode(true));
        added = true;
      });
      if (!added) break;
    }
  }

  // <use href="sprite.svg#id"> trỏ tới file ngoài -> nhúng symbol vào
  async function inlineExternalUse(clone) {
    for (const u of [...clone.querySelectorAll('use')]) {
      const href = u.getAttribute('href') || u.getAttributeNS(XLINK, 'href') || '';
      if (!href || href[0] === '#') continue;
      const [file, id] = href.split('#');
      if (!id) continue;
      try {
        const abs = new URL(file, location.href).href;
        let txt = extCache.get(abs);
        if (txt === undefined) { txt = await fetchSvg(abs); extCache.set(abs, txt); }
        if (!txt) continue;
        const doc = new DOMParser().parseFromString(txt, 'image/svg+xml');
        const t = doc.querySelector(`[id="${CSS.escape(id)}"]`);
        if (!t) continue;
        const defs = clone.querySelector(':scope > defs') || clone.insertBefore(document.createElementNS(NS, 'defs'), clone.firstChild);
        defs.appendChild(document.importNode(t, true));
        u.setAttribute('href', '#' + id);
        u.removeAttribute('xlink:href');
      } catch {}
    }
  }

  async function normalize(svg) {
    if (!cssDb) buildCssDb();
    const clone = svg.cloneNode(true);
    const A = [svg, ...svg.querySelectorAll('*')], B = [clone, ...clone.querySelectorAll('*')];
    let anim = !!svg.querySelector('animate,animateTransform,animateMotion,set');
    const usedKf = new Set();
    let css = '';

    A.forEach((s, i) => {
      const d = B[i];
      [...d.attributes].forEach(a => /^on/i.test(a.name) && d.removeAttribute(a.name));
      if (s.localName === 'script') { d._rm = 1; return; }

      // Giữ lại CSS animation/transition áp từ stylesheet của trang
      let decls = '';
      for (const r of cssDb.rules) {
        let m = false;
        try { m = s.matches(r.sel); } catch {}
        if (m) decls += r.decl;
      }
      if (decls) { d.setAttribute('data-sx', i); css += `[data-sx="${i}"]{${decls}}\n`; }
      const an = getComputedStyle(s).animationName;
      if (an && an !== 'none') { anim = true; an.split(',').forEach(n => usedKf.add(n.trim())); }

      if (!SHAPES.has(s.localName) || s.closest('defs,symbol,clipPath,mask,pattern,marker')) return;
      const cs = getComputedStyle(s);
      const set = (a, v) => { if (v && !d.hasAttribute(a) && !d.style.getPropertyValue(a)) d.setAttribute(a, v); };
      set('fill', cs.fill);
      if (cs.stroke && cs.stroke !== 'none') {
        set('stroke', cs.stroke);
        set('stroke-width', cs.strokeWidth);
        if (cs.strokeLinecap !== 'butt') set('stroke-linecap', cs.strokeLinecap);
        if (cs.strokeLinejoin !== 'miter') set('stroke-linejoin', cs.strokeLinejoin);
      }
    });
    B.filter(e => e._rm).forEach(e => e.remove());

    usedKf.forEach(n => { const k = cssDb.kf.get(n); if (k) css += k + '\n'; });
    if (css) {
      const st = document.createElementNS(NS, 'style');
      st.textContent = css;
      clone.insertBefore(st, clone.firstChild);
    }

    if (!clone.getAttribute('xmlns')) clone.setAttribute('xmlns', NS);
    if (!clone.getAttribute('viewBox')) {
      const r = svg.getBoundingClientRect();
      let w = parseFloat(clone.getAttribute('width')) || r.width;
      let hh = parseFloat(clone.getAttribute('height')) || r.height;
      if (!w || !hh) { try { const b = svg.getBBox(); w = b.x + b.width; hh = b.y + b.height; } catch {} }
      if (w && hh) clone.setAttribute('viewBox', `0 0 ${round(w)} ${round(hh)}`);
    }
    const vb = (clone.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number);
    const bad = v => !v || /%|auto/.test(v);
    if (vb.length === 4 && vb[2] > 0) {
      if (bad(clone.getAttribute('width'))) clone.setAttribute('width', vb[2]);
      if (bad(clone.getAttribute('height'))) clone.setAttribute('height', vb[3]);
    }
    const stl = clone.getAttribute('style');
    if (stl) clone.setAttribute('style', stl.replace(/display\s*:\s*none;?/gi, ''));
    await inlineExternalUse(clone);
    fixRefs(clone);
    return { code: ser.serializeToString(clone), anim };
  }

  function symbolToSvg(sym) {
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('xmlns', NS);
    const vb = sym.getAttribute('viewBox') || '0 0 24 24';
    const p = vb.split(/[\s,]+/).map(Number);
    s.setAttribute('viewBox', vb);
    s.setAttribute('width', p[2] || 24);
    s.setAttribute('height', p[3] || 24);
    [...sym.childNodes].forEach(n => s.appendChild(n.cloneNode(true)));
    s.querySelectorAll('script').forEach(e => e.remove());
    fixRefs(s);
    return ser.serializeToString(s);
  }

  async function fetchSvg(url) {
    if (/^data:/i.test(url)) {
      try {
        const i = url.indexOf(','), meta = url.slice(0, i), body = url.slice(i + 1);
        const t = /;base64/i.test(meta)
          ? new TextDecoder().decode(Uint8Array.from(atob(body), c => c.charCodeAt(0)))
          : decodeURIComponent(body);
        if (/<svg[\s>]/i.test(t)) return t;
      } catch {}
    }
    const tries = [{}, { credentials: 'include' }, { credentials: 'omit', referrerPolicy: 'no-referrer' }, { cache: 'force-cache' }];
    for (const o of tries) {
      try {
        const r = await fetch(url, o);
        if (!r.ok) continue;
        const t = await r.text();
        if (/<svg[\s>]/i.test(t)) return t;
      } catch {}
    }
    return null;
  }

  const isSvgUrl = u => /^data:image\/svg\+xml/i.test(u) || /\.svg($|[?#])/i.test(u);
  const fileName = u => { try { return decodeURIComponent(new URL(u, location.href).pathname.split('/').pop() || '').replace(/\.svg$/i, ''); } catch { return ''; } };

  async function collect() {
    for (const svg of [...document.querySelectorAll('svg')]) {
      if (svg.parentElement && svg.parentElement.closest('svg')) continue;
      const syms = svg.querySelectorAll(':scope > symbol, :scope > defs > symbol');
      if (syms.length) {
        syms.forEach(sym => add({ kind: 'sprite', name: sym.id || `symbol-${++counters.sprite}`, code: symbolToSvg(sym) }));
        continue;
      }
      if (!svg.children.length) continue;
      const t = svg.querySelector(':scope > title');
      const name = svg.getAttribute('aria-label') || (t && t.textContent.trim()) || svg.id || `svg-${++counters.inline}`;
      try { const n = await normalize(svg); add({ kind: 'inline', name, code: n.code, anim: n.anim }); } catch {}
    }

    const remote = new Map();
    document.querySelectorAll('img').forEach(img => {
      const src = img.currentSrc || img.src;
      if (src && isSvgUrl(src) && !remote.has(src)) remote.set(src, { kind: 'img', name: img.alt || fileName(src) || `anh-${++counters.img}` });
    });
    const all = document.querySelectorAll('*');
    for (let i = 0; i < all.length && i < 6000; i++) {
      const bg = getComputedStyle(all[i]).backgroundImage;
      if (!bg || bg === 'none' || bg.indexOf('svg') < 0) continue;
      for (const m of bg.matchAll(/url\(\s*(["']?)(.*?)\1\s*\)/g)) {
        const u = m[2];
        if (isSvgUrl(u) && !remote.has(u)) remote.set(u, { kind: 'bg', name: fileName(u) || `nen-${++counters.bg}` });
      }
    }
    await Promise.all([...remote].map(async ([url, meta]) => {
      const abs = /^data:/i.test(url) ? url : new URL(url, location.href).href;
      const code = await fetchSvg(abs);
      add({ ...meta, code, url: abs });
    }));
  }

  /* ---------- Xuất file ---------- */
  function save(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
  }

  async function copy(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch {}
    // Dự phòng: textarea nằm trong shadow root (tránh bị trang chặn focus)
    const ta = h('textarea', { style: 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;font-size:16px' });
    ta.value = text;
    app.append(ta);
    ta.focus();
    ta.select();
    try { ta.setSelectionRange(0, text.length); } catch {}
    let ok = false;
    try { ok = document.execCommand('copy'); } catch {}
    ta.remove();
    return ok;
  }

  // Nếu mọi cách tự động đều thất bại -> hiện hộp để người dùng giữ và sao chép tay
  async function doCopy(text, okMsg) {
    if (await copy(text)) return say(okMsg);
    manualCopy(text);
  }

  function manualCopy(text) {
    const ta = h('textarea', { class: 'manual', readonly: true });
    ta.value = text;
    sheet.replaceChildren(h('div', { class: 'panel' },
      h('div', { class: 'grab' }),
      h('div', { class: 'ph' }, h('b', {}, 'Sao chép thủ công')),
      h('p', { class: 'note' }, 'Trình duyệt chặn sao chép tự động. Nhấn giữ trong ô bên dưới → Chọn tất cả → Sao chép.'),
      ta,
      h('div', { class: 'acts' },
        h('button', { class: 'btn pri', onclick: () => { ta.focus(); ta.select(); try { ta.setSelectionRange(0, text.length); } catch {} } }, 'Chọn tất cả'),
        h('button', { class: 'btn', onclick: () => sheet.classList.remove('show') }, 'Đóng'))));
    sheet.classList.add('show');
    setTimeout(() => { ta.focus(); ta.select(); }, 50);
  }

  async function toPng(it) {
    const img = new Image();
    img.src = it.uri;
    await img.decode();
    const w = it.w || img.naturalWidth || 256, hh = it.h || img.naturalHeight || 256;
    const k = Math.min(8, Math.max(1, 1024 / Math.max(w, hh)));
    const c = h('canvas', { width: Math.round(w * k), height: Math.round(hh * k) });
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(), 'image/png'));
  }

  const CRC = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
  })();
  const crc32 = u8 => { let c = -1; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };

  function zip(files) {
    const enc = new TextEncoder();
    const parts = [], central = [];
    let off = 0;
    for (const f of files) {
      const nm = enc.encode(f.name), data = enc.encode(f.data), crc = crc32(data);
      const l = new DataView(new ArrayBuffer(30));
      l.setUint32(0, 0x04034b50, true); l.setUint16(4, 20, true); l.setUint16(6, 0x0800, true);
      l.setUint16(12, 33, true); l.setUint32(14, crc, true); l.setUint32(18, data.length, true);
      l.setUint32(22, data.length, true); l.setUint16(26, nm.length, true);
      const c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true);
      c.setUint16(14, 33, true); c.setUint32(16, crc, true); c.setUint32(20, data.length, true);
      c.setUint32(24, data.length, true); c.setUint16(28, nm.length, true); c.setUint32(42, off, true);
      parts.push(l, nm, data);
      central.push(c, nm);
      off += 30 + nm.length + data.length;
    }
    const cdSize = central.reduce((s, x) => s + (x.byteLength ?? x.length), 0);
    const e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
    e.setUint32(12, cdSize, true); e.setUint32(16, off, true);
    return new Blob([...parts, ...central, e], { type: 'application/zip' });
  }

  const fileOf = it => slug(it.name) + '.svg';

  /* ---------- Giao diện ---------- */
  const host = h('div', { id: HOST_ID });
  host.style.cssText = 'all:initial';
  const root = host.attachShadow({ mode: 'open' });
  document.documentElement.appendChild(host);
  document.documentElement.style.overflow = 'hidden';

  const CSS = `
:host{all:initial}
*{box-sizing:border-box;margin:0;padding:0;-webkit-tap-highlight-color:transparent}
button,input,textarea{font:inherit;color:inherit}
button{cursor:pointer;background:none;border:0}
.app{--bg:#f5f4f0;--sf:#fff;--ink:#17191e;--mu:#6c7079;--ln:#e3e1da;--ac:#d9480f;--aci:#fff;
position:fixed;inset:0;z-index:2147483647;display:flex;flex-direction:column;background:var(--bg);color:var(--ink);
font:15px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;-webkit-text-size-adjust:100%}
@media(prefers-color-scheme:dark){.app{--bg:#111215;--sf:#1a1c20;--ink:#ecebe8;--mu:#9a9da5;--ln:#2a2d33;--ac:#ff8a5c;--aci:#1a0d06}}
header{flex:none;display:flex;align-items:center;gap:12px;padding:calc(env(safe-area-inset-top,0px) + 14px) 16px 10px}
header div{flex:1;min-width:0}
h1{font-size:19px;font-weight:650;letter-spacing:-.01em}
header p{font-size:12.5px;color:var(--mu);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.x{width:40px;height:40px;border-radius:50%;border:1px solid var(--ln);background:var(--sf);display:grid;place-items:center}
.tools{flex:none;padding:0 16px 8px;display:flex;flex-direction:column;gap:10px}
.search{height:44px;border-radius:12px;border:1px solid var(--ln);background:var(--sf);padding:0 14px;font-size:16px;width:100%;outline:0}
.search:focus{border-color:var(--ac)}
.row{display:flex;gap:8px;align-items:center}
.chips{display:flex;gap:8px;overflow-x:auto;flex:1;scrollbar-width:none;padding-bottom:2px}
.chips::-webkit-scrollbar{display:none}
.chip{flex:none;height:34px;padding:0 13px;border-radius:17px;border:1px solid var(--ln);background:var(--sf);font-size:13.5px;color:var(--mu)}
.chip.on{background:var(--ink);border-color:var(--ink);color:var(--bg)}
.chip small{opacity:.7;margin-left:5px;font-size:12px}
.all{flex:none;height:34px;padding:0 4px;font-size:13.5px;font-weight:600;color:var(--ac)}
.tg{flex:none;height:32px;padding:0 13px 0 9px;border-radius:16px;border:1px solid var(--ln);background:var(--sf);font-size:13px;display:flex;gap:7px;align-items:center}
.tg i{width:17px;height:17px;border-radius:5px;border:1.5px solid var(--mu);display:grid;place-items:center;color:transparent}
.tg.on i{background:var(--ac);border-color:var(--ac);color:var(--aci)}
.tg svg{width:12px;height:12px}
.hint{font-size:12.5px;color:var(--mu);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
main{flex:1;min-height:0;overflow:auto;-webkit-overflow-scrolling:touch;padding:6px 16px calc(env(safe-area-inset-bottom,0px) + 96px);
display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:12px;align-content:start;align-items:start}
.card{position:relative;display:flex;flex-direction:column;min-width:0;background:var(--sf);border:1px solid var(--ln);border-radius:14px}
.card.on{border-color:var(--ac);box-shadow:0 0 0 1px var(--ac)}
.thumb{display:block;position:relative;flex:none;width:100%;height:150px;min-height:150px;cursor:pointer;border-radius:13px 13px 0 0;overflow:hidden}
.thumb,.p-check{background-color:#fff;background-image:conic-gradient(#eceae5 25%,transparent 0 50%,#eceae5 0 75%,transparent 0);background-size:16px 16px}
.thumb img{display:block;width:100%;height:100%;object-fit:contain;padding:16px;box-sizing:border-box}
.chk{position:absolute;top:6px;left:6px;width:34px;height:34px;display:grid;place-items:center;z-index:2}
.chk i{width:24px;height:24px;border-radius:7px;border:1.5px solid rgba(0,0,0,.28);background:rgba(255,255,255,.92);display:grid;place-items:center;color:transparent}
.card.on .chk i{background:var(--ac);border-color:var(--ac);color:var(--aci)}
.chk svg{width:15px;height:15px}
.bd{position:absolute;top:8px;right:8px;display:flex;gap:4px;z-index:2;pointer-events:none}
.bd span{height:22px;padding:0 7px;border-radius:11px;background:rgba(23,25,30,.82);color:#fff;font-size:11.5px;font-weight:600;display:flex;align-items:center}
.bd .an{background:var(--ac);color:var(--aci)}
.meta{flex:none;padding:10px 12px 11px;border-top:1px solid var(--ln)}
.meta b{display:block;font-size:13.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.meta span{font-size:12px;color:var(--mu)}
.empty{grid-column:1/-1;text-align:center;color:var(--mu);padding:64px 24px}
.empty b{display:block;color:var(--ink);font-size:16px;margin-bottom:4px}
.sel{position:absolute;left:12px;right:12px;bottom:calc(env(safe-area-inset-bottom,0px) + 12px);max-width:536px;margin:0 auto;
background:var(--ink);color:var(--bg);border-radius:16px;padding:8px 8px 8px 16px;display:flex;align-items:center;gap:6px;
transform:translateY(150%);transition:transform .22s ease}
.sel.show{transform:none}
.sel span{flex:1;font-weight:600;font-size:14.5px}
.sel button{height:40px;padding:0 14px;border-radius:11px;font-weight:600;font-size:14px;display:flex;align-items:center;gap:7px}
.sel .ghost{opacity:.75}
.sel .go{background:var(--ac);color:var(--aci)}
.sheet{position:absolute;inset:0;background:rgba(0,0,0,.46);display:none}
.sheet.show{display:block}
.panel{position:absolute;left:0;right:0;bottom:0;max-width:560px;margin:0 auto;max-height:92%;overflow:auto;background:var(--sf);
border-radius:20px 20px 0 0;padding:10px 16px calc(env(safe-area-inset-bottom,0px) + 16px)}
.grab{width:38px;height:4px;border-radius:2px;background:var(--ln);margin:0 auto 12px}
.ph{display:flex;align-items:baseline;justify-content:space-between;gap:10px;margin-bottom:10px}
.ph b{font-size:17px;font-weight:650;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ph span{font-size:12.5px;color:var(--mu);flex:none}
.prev{height:220px;border-radius:12px;border:1px solid var(--ln);display:grid;place-items:center;overflow:hidden}
.prev img{max-width:100%;max-height:100%;padding:16px}
.p-light{background:#fff}.p-dark{background:#17181c}
.seg{display:flex;gap:4px;margin:10px 0 12px;background:var(--bg);border-radius:10px;padding:3px}
.seg button{flex:1;height:32px;border-radius:8px;font-size:13px;color:var(--mu)}
.seg button.on{background:var(--sf);color:var(--ink);font-weight:600;box-shadow:0 0 0 1px var(--ln)}
dl{display:grid;grid-template-columns:auto 1fr;gap:6px 14px;font-size:13px;margin-bottom:12px}
dt{color:var(--mu)}dd{word-break:break-all}
pre{font:12px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--bg);border:1px solid var(--ln);border-radius:10px;
padding:10px 12px;max-height:150px;overflow:auto;white-space:pre-wrap;word-break:break-all;margin-bottom:12px;user-select:text;-webkit-user-select:text}
.manual{display:block;width:100%;height:220px;resize:none;font:12px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--bg);
border:1px solid var(--ln);border-radius:10px;padding:10px 12px;margin-bottom:12px;user-select:text;-webkit-user-select:text}
.note{font-size:13px;color:var(--mu);margin-bottom:12px}
.acts{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.btn{height:46px;border-radius:12px;border:1px solid var(--ln);background:var(--sf);font-weight:600;font-size:14.5px;display:flex;align-items:center;justify-content:center;gap:8px}
.btn.pri{background:var(--ac);border-color:var(--ac);color:var(--aci)}
.toast{position:absolute;left:50%;bottom:calc(env(safe-area-inset-bottom,0px) + 90px);transform:translate(-50%,12px);background:var(--ink);color:var(--bg);
padding:10px 16px;border-radius:999px;font-size:13.5px;font-weight:600;opacity:0;pointer-events:none;transition:.2s;white-space:nowrap;z-index:5}
.toast.show{opacity:1;transform:translate(-50%,0)}
.load{margin:auto;color:var(--mu)}
`;

  const app = h('div', { class: 'app' });
  root.append(h('style', {}, CSS), app);
  app.append(h('div', { class: 'load' }, 'Đang quét trang…'));

  await collect();

  const state = { filter: 'all', q: '', dedupe: true };
  const selected = new Set();
  const cards = new Map();

  const toast = h('div', { class: 'toast' });
  let tt;
  const say = m => { toast.textContent = m; toast.classList.add('show'); clearTimeout(tt); tt = setTimeout(() => toast.classList.remove('show'), 1800); };

  const close = () => { host.remove(); document.documentElement.style.overflow = ''; removeEventListener('keydown', onKey); };
  const onKey = e => { if (e.key === 'Escape') sheet.classList.contains('show') ? sheet.classList.remove('show') : close(); };
  addEventListener('keydown', onKey);

  const base = () => state.dedupe ? items.filter(i => i.dupOf == null) : items;
  const visible = () => base().filter(it =>
    (state.filter === 'all' || (state.filter === 'anim' ? it.anim : it.kind === state.filter)) &&
    (!state.q || it.name.toLowerCase().includes(state.q)));

  const sub = h('p', {}, location.hostname);
  const search = h('input', { class: 'search', type: 'search', placeholder: 'Tìm theo tên…', oninput: e => { state.q = e.target.value.trim().toLowerCase(); render(); } });
  const chips = h('div', { class: 'chips' });
  const allBtn = h('button', { class: 'all', onclick: toggleAll }, 'Chọn hết');
  const dedupeBtn = h('button', { class: 'tg on', 'aria-pressed': 'true', onclick: toggleDedupe },
    h('i', { html: ico('check') }), 'Ẩn icon trùng');
  const hint = h('span', { class: 'hint' });
  const grid = h('main');
  const selCount = h('span');
  const selbar = h('div', { class: 'sel' },
    selCount,
    h('button', { class: 'ghost', onclick: () => { selected.clear(); syncSel(); } }, 'Bỏ chọn'),
    h('button', { class: 'go', onclick: downloadZip, html: ico('zip') + 'Tải ZIP' }));
  const sheet = h('div', { class: 'sheet', onclick: e => e.target === sheet && sheet.classList.remove('show') });

  app.replaceChildren(
    h('header', {}, h('div', {}, h('h1', {}, 'Trình trích xuất SVG'), sub),
      h('button', { class: 'x', 'aria-label': 'Đóng', onclick: close, html: ico('close') })),
    h('div', { class: 'tools' }, search,
      h('div', { class: 'row' }, chips, allBtn),
      h('div', { class: 'row' }, dedupeBtn, hint)),
    grid, selbar, sheet, toast);

  function toggleDedupe() {
    state.dedupe = !state.dedupe;
    dedupeBtn.classList.toggle('on', state.dedupe);
    dedupeBtn.setAttribute('aria-pressed', state.dedupe);
    if (state.dedupe) items.forEach(i => i.dupOf != null && selected.delete(i.id));
    renderChips();
    render();
    syncSel();
  }

  function renderChips() {
    chips.replaceChildren();
    const b = base();
    const defs = [['all', 'Tất cả'], ...Object.entries(KIND), ['anim', 'Hiệu ứng']];
    defs.forEach(([k, label]) => {
      const n = k === 'all' ? b.length : k === 'anim' ? b.filter(i => i.anim).length : b.filter(i => i.kind === k).length;
      if (k !== 'all' && !n) return;
      chips.append(h('button', { class: 'chip' + (state.filter === k ? ' on' : ''), onclick: () => { state.filter = k; renderChips(); render(); syncSel(); } }, label, h('small', {}, n)));
    });
    if (state.filter !== 'all' && !chips.querySelector('.on')) { state.filter = 'all'; renderChips(); }
  }

  function render() {
    grid.replaceChildren();
    cards.clear();
    const list = visible();
    const dupTotal = items.filter(i => i.dupOf != null).length;
    sub.textContent = `${location.hostname} · ${base().length} SVG`;
    hint.textContent = !dupTotal ? 'Không có icon trùng'
      : state.dedupe ? `Đã ẩn ${dupTotal} bản trùng` : `${dupTotal} icon trùng đang hiển thị`;
    if (!list.length) {
      grid.append(h('div', { class: 'empty' }, h('b', {}, items.length ? 'Không có kết quả' : 'Không tìm thấy SVG nào'),
        items.length ? 'Thử đổi bộ lọc hoặc từ khóa.' : 'Trang này không nhúng SVG hoặc chúng được tải sau. Cuộn trang rồi chạy lại.'));
      return;
    }
    list.forEach(it => {
      const dim = it.w ? `${it.w}×${it.h}` : '—';
      const badges = [];
      if (state.dedupe && it.dups) badges.push(h('span', {}, `×${it.dups + 1}`));
      if (!state.dedupe && it.dupOf != null) badges.push(h('span', {}, 'Trùng'));
      if (it.anim) badges.push(h('span', { class: 'an' }, '✦ Động'));
      const c = h('article', { class: 'card' + (selected.has(it.id) ? ' on' : '') },
        h('button', { class: 'chk', 'aria-label': 'Chọn', onclick: () => toggle(it.id) }, h('i', { html: ico('check') })),
        badges.length ? h('div', { class: 'bd' }, badges) : null,
        h('div', { class: 'thumb', role: 'button', tabindex: '0', 'aria-label': it.name, onclick: () => openSheet(it) },
          h('img', { src: it.uri, alt: '', decoding: 'async' })),
        h('div', { class: 'meta' }, h('b', {}, it.name), h('span', {}, `${KIND[it.kind]} · ${dim}`)));
      cards.set(it.id, c);
      grid.append(c);
    });
  }

  function syncSel() {
    cards.forEach((c, id) => c.classList.toggle('on', selected.has(id)));
    selCount.textContent = `Đã chọn ${selected.size}`;
    selbar.classList.toggle('show', selected.size > 0);
    const v = visible();
    allBtn.textContent = v.length && v.every(i => selected.has(i.id)) ? 'Bỏ chọn hết' : 'Chọn hết';
  }
  function toggle(id) { selected.has(id) ? selected.delete(id) : selected.add(id); syncSel(); }
  function toggleAll() {
    const v = visible();
    const every = v.length && v.every(i => selected.has(i.id));
    v.forEach(i => every ? selected.delete(i.id) : selected.add(i.id));
    syncSel();
  }

  async function downloadZip() {
    const picks = items.filter(i => selected.has(i.id) && i.code);
    if (!picks.length) return say('Mục đã chọn không có mã nguồn');
    const used = new Map();
    const files = picks.map(i => {
      let n = fileOf(i);
      const k = used.get(n) || 0;
      used.set(n, k + 1);
      if (k) n = n.replace(/\.svg$/, `-${k + 1}.svg`);
      return { name: n, data: i.code };
    });
    save(zip(files), `svg-${slug(location.hostname)}.zip`);
    say(`Đã tạo ZIP (${files.length} tệp)`);
  }

  function openSheet(it) {
    const bgBtns = {};
    const prev = h('div', { class: 'prev p-check' }, h('img', { src: it.uri, alt: it.name }));
    const seg = h('div', { class: 'seg' });
    [['p-check', 'Ô caro'], ['p-light', 'Sáng'], ['p-dark', 'Tối']].forEach(([cls, label], i) => {
      bgBtns[cls] = h('button', {
        class: i === 0 ? 'on' : '', onclick: () => {
          prev.className = 'prev ' + cls;
          Object.entries(bgBtns).forEach(([k, b]) => b.classList.toggle('on', k === cls));
        }
      }, label);
      seg.append(bgBtns[cls]);
    });

    const info = h('dl', {},
      h('dt', {}, 'Loại'), h('dd', {}, KIND[it.kind]),
      h('dt', {}, 'Kích thước'), h('dd', {}, it.w ? `${it.w} × ${it.h}` : 'Không xác định'),
      it.code ? [h('dt', {}, 'Dung lượng'), h('dd', {}, fmtBytes(new Blob([it.code]).size))] : null,
      it.anim ? [h('dt', {}, 'Hiệu ứng'), h('dd', {}, 'Có (đã giữ trong mã SVG)')] : null,
      it.dups ? [h('dt', {}, 'Trùng lặp'), h('dd', {}, `${it.dups} bản giống nhau`)] : null,
      it.url ? [h('dt', {}, 'Nguồn'), h('dd', {}, it.url.startsWith('data:') ? 'Data URI' : it.url)] : null);

    const acts = h('div', { class: 'acts' });
    if (it.code) {
      acts.append(
        h('button', { class: 'btn pri', html: ico('copy') + 'Sao chép mã', onclick: () => doCopy(it.code, 'Đã sao chép mã SVG') }),
        h('button', { class: 'btn', html: ico('download') + 'Tải SVG', onclick: () => { save(new Blob([it.code], { type: 'image/svg+xml' }), fileOf(it)); say('Đã tải ' + fileOf(it)); } }),
        h('button', { class: 'btn', html: ico('image') + 'Tải PNG', onclick: async () => {
          try { save(await toPng(it), slug(it.name) + '.png'); say(it.anim ? 'Đã tải PNG (khung đầu tiên)' : 'Đã tải PNG'); } catch { say('Không xuất được PNG'); }
        } }),
        h('button', { class: 'btn', html: ico('share') + 'Chia sẻ', onclick: async () => {
          const f = new File([it.code], fileOf(it), { type: 'image/svg+xml' });
          try {
            if (navigator.canShare && navigator.canShare({ files: [f] })) await navigator.share({ files: [f] });
            else { save(f, fileOf(it)); say('Thiết bị không hỗ trợ chia sẻ, đã tải xuống'); }
          } catch {}
        } }),
        h('button', { class: 'btn', style: 'grid-column:1/-1', html: ico('link') + 'Sao chép Data URI', onclick: () => doCopy(it.uri, 'Đã sao chép Data URI') }));
    } else {
      acts.append(
        h('button', { class: 'btn pri', html: ico('link') + 'Sao chép liên kết', onclick: () => doCopy(it.url, 'Đã sao chép liên kết') }),
        h('button', { class: 'btn', html: ico('download') + 'Mở tệp gốc', onclick: () => open(it.url, '_blank', 'noopener') }));
    }

    sheet.replaceChildren(h('div', { class: 'panel' },
      h('div', { class: 'grab' }),
      h('div', { class: 'ph' }, h('b', {}, it.name), h('span', {}, KIND[it.kind])),
      prev, seg, info,
      it.code ? h('pre', {}, it.code) : h('p', { class: 'note' }, 'Không đọc được mã nguồn vì máy chủ chặn truy cập chéo nguồn (CORS). Bạn vẫn có thể sao chép liên kết hoặc mở tệp gốc.'),
      acts));
    sheet.classList.add('show');
  }

  renderChips();
  render();
  syncSel();
})();
