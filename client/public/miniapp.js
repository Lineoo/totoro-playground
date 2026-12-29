(() => {
  const screenEl = document.getElementById('screen');
  const pageScroll = document.getElementById('pageScroll');
  const appEl = document.getElementById('app');
  const navEl = document.getElementById('nav');
  const navBack = document.getElementById('navBack');
  const navTitle = document.getElementById('navTitle');
  const tabbarEl = document.getElementById('tabbar');
  const modalEl = document.getElementById('modal');
  const modalTitle = document.getElementById('modalTitle');
  const modalContent = document.getElementById('modalContent');
  const modalActions = document.getElementById('modalActions');
  const loadingEl = document.getElementById('loading');
  const loadingTitle = document.getElementById('loadingTitle');
  const toastEl = document.getElementById('toast');
  const statusEl = document.getElementById('status');
  const pullIndicator = document.getElementById('pullIndicator');
  const state = { snapshot: null, key: '', treeKey: '', path: '', busy: false, modalId: 0, pullStartY: null, pullTriggered: false, styles: new Set() };

  function el(tag) { return document.createElement(tag); }

  function assetSrc(src) {
    if (!src || typeof src !== 'string') return '';
    if (/^(https?:|data:|wxfile:|blob:)/.test(src)) return src;
    if (src.startsWith('/')) return src;
    if (src.startsWith('../../')) return '/' + src.replace(/^(\.\.\/)+/, '');
    return src;
  }

  function renderMap(node, snapshot) {
    const a = node.attr || {};
    const wrap = el('wx-map');
    if (a.class) wrap.className = a.class;
    if (a.style) wrap.setAttribute('style', a.style);
    const view = (snapshot && snapshot.ui && snapshot.ui.mapViews && snapshot.ui.mapViews[a.id]) || null;
    const all = [];
    for (const pl of a.polyline || []) for (const q of pl.points || []) all.push([Number(q.latitude), Number(q.longitude)]);
    if (view && Array.isArray(view.includePoints)) {
      for (const q of view.includePoints) all.push([Number(q.latitude), Number(q.longitude)]);
    }
    const pts = all.filter((p) => p.every(Number.isFinite));
    let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
    for (const p of pts) {
      minLat = Math.min(minLat, p[0]); maxLat = Math.max(maxLat, p[0]);
      minLng = Math.min(minLng, p[1]); maxLng = Math.max(maxLng, p[1]);
    }
    if (pts.length) {
      const padLat = (maxLat - minLat) * 0.15 || 0.001;
      const padLng = (maxLng - minLng) * 0.15 || 0.001;
      minLat -= padLat; maxLat += padLat; minLng -= padLng; maxLng += padLng;
      const W = 390, H = 844;
      const xy = (p) => [((p[1] - minLng) / (maxLng - minLng)) * W, H - ((p[0] - minLat) / (maxLat - minLat)) * H];
      const lines = (a.polyline || []).map((pl) => {
        const list = (pl.points || []).map((q) => xy([Number(q.latitude), Number(q.longitude)]));
        return '<polyline points="' + list.map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ') +
          '" fill="none" stroke="' + (pl.color || '#07c160') + '" stroke-width="' + (pl.width || 6) + '"/>';
      }).join('');
      const marks = (a.markers || []).map((m) => {
        const c = xy([Number(m.latitude), Number(m.longitude)]);
        const color = m.callout && m.callout.color ? m.callout.color : '#ff4d4f';
        return '<circle cx="' + c[0].toFixed(1) + '" cy="' + c[1].toFixed(1) + '" r="6" fill="' + color + '" stroke="#fff" stroke-width="2"/>';
      }).join('');
      wrap.innerHTML = '<svg viewBox="0 0 390 844" preserveAspectRatio="none">' + lines + marks + '</svg>';
    } else {
      wrap.innerHTML = '<div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:#999">地图</div>';
    }
    const layer = el('div');
    layer.setAttribute('style', 'position:absolute;inset:0;');
    for (const child of node.children || []) {
      const d = renderNode(child, snapshot);
      if (d) layer.appendChild(d);
    }
    wrap.appendChild(layer);
    if (node.nid !== undefined) wrap.setAttribute('data-nid', String(node.nid));
    return wrap;
  }

  function setAttrs(node, out) {
    const a = node.attr || {};
    for (const [k, v] of Object.entries(a)) {
      if (v === null || v === undefined) continue;
      if (typeof v === 'object' || typeof v === 'function') continue;
      if (k === 'class') out.className = String(v);
      else if (k === 'style') out.setAttribute('style', String(v));
      else if (k === 'id') out.id = String(v);
      else out.setAttribute(k, String(v));
    }
  }

  function renderNode(node, snapshot) {
    if (node === null || node === undefined) return null;
    if (typeof node === 'string' || typeof node === 'number') return document.createTextNode(String(node));
    if (typeof node !== 'object') return document.createTextNode(String(node));
    if (node.tag === 'wx-page') {
      const frag = document.createDocumentFragment();
      for (const child of node.children || []) {
        const d = renderNode(child, snapshot);
        if (d) frag.appendChild(d);
      }
      return frag;
    }
    if (node.tag === 'wx-map') return renderMap(node, snapshot);
    if (node.tag === 'wx-slot' || node.tag === 'slot') {
      const frag = document.createDocumentFragment();
      for (const child of node.children || []) {
        const d = renderNode(child, snapshot);
        if (d) frag.appendChild(d);
      }
      return frag;
    }
    const out = el(node.tag);
    setAttrs(node, out);
    if (node.comp) out.classList.add('wx-comp');
    if (node.nid !== undefined) out.setAttribute('data-nid', String(node.nid));
    const a = node.attr || {};
    if (node.tag === 'wx-video') {
      const video = el('video');
      if (a.src) video.src = assetSrc(a.src);
      if (a.poster) video.poster = assetSrc(a.poster);
      if (a.controls !== undefined && a.controls !== false && a.controls !== 'false') video.controls = true;
      if (a.autoplay) video.autoplay = true;
      if (a.loop) video.loop = true;
      if (a.muted) video.muted = true;
      if (a['object-fit']) video.style.objectFit = a['object-fit'];
      if (node.nid !== undefined) video.setAttribute('data-nid', String(node.nid));
      if (a.class) video.className = a.class;
      if (a.style) video.setAttribute('style', a.style);
      video.setAttribute('playsinline', '');
      return video;
    }
    if (node.tag === 'wx-canvas') {
      const canvas = el('canvas');
      if (a.canvasId || a.id) canvas.id = a.canvasId || a.id;
      if (a.width) canvas.width = Number(a.width) || 300;
      if (a.height) canvas.height = Number(a.height) || 150;
      if (a.class) canvas.className = a.class;
      if (a.style) canvas.setAttribute('style', a.style);
      if (node.nid !== undefined) canvas.setAttribute('data-nid', String(node.nid));
      return canvas;
    }
    if (node.tag === 'wx-image') {
      const img = el('img');
      img.src = assetSrc(a.src);
      img.alt = '';
      const fit = a.mode === 'aspectFill' ? 'cover' : (a.mode === 'aspectFit' ? 'contain' : 'fill');
      img.style.objectFit = fit;
      out.appendChild(img);
      return out;
    }
    if (node.tag === 'wx-input') {
      const input = el('input');
      input.type = a.password ? 'password' : (a.type === 'number' || a.type === 'digit' ? 'text' : (a.type || 'text'));
      if (a.type === 'number' || a.type === 'digit') input.setAttribute('inputmode', a.type === 'digit' ? 'decimal' : 'numeric');
      if (a.placeholder !== undefined) input.placeholder = String(a.placeholder);
      if (a.value !== undefined) input.value = String(a.value);
      if (a.maxlength !== undefined) input.setAttribute('maxlength', String(a.maxlength));
      if (a.disabled) input.disabled = true;
      if (a.type === 'nickname') input.type = 'text';
      out.appendChild(input);
      return out;
    }
    if (node.tag === 'wx-textarea') {
      const ta = el('textarea');
      if (a.placeholder !== undefined) ta.placeholder = String(a.placeholder);
      if (a.value !== undefined) ta.value = String(a.value);
      if (a.maxlength !== undefined) ta.setAttribute('maxlength', String(a.maxlength));
      if (a.disabled) ta.disabled = true;
      if (a.autoHeight) ta.style.height = 'auto';
      out.appendChild(ta);
      return out;
    }
    if (node.tag === 'wx-switch') {
      const checked = a.checked === true || a.checked === 'true' || a.checked === 1;
      out.setAttribute('data-checked', checked ? 'true' : 'false');
      const track = el('div');
      track.className = 'dsh-switch-track';
      const thumb = el('div');
      thumb.className = 'dsh-switch-thumb';
      out.appendChild(track);
      out.appendChild(thumb);
      return out;
    }
    if (node.tag === 'wx-rich-text') {
      let html = '';
      if (typeof a.nodes === 'string') html = a.nodes;
      else if (Array.isArray(node.children)) html = node.children.filter((c) => typeof c === 'string').join('');
      out.innerHTML = html;
      return out;
    }
    if (node.tag === 'wx-button') {
      if (a.disabled) out.setAttribute('disabled', '');
    }
    for (const child of node.children || []) {
      const d = renderNode(child, snapshot);
      if (d) out.appendChild(d);
    }
    return out;
  }

  function renderChrome(snap) {
    const page = snap.page || null;
    const win = page && page.window || {};
    const customNav = win.navigationStyle === 'custom';
    if (!snap.path) {
      navEl.hidden = true;
      tabbarEl.hidden = true;
      pageScroll.style.visibility = 'hidden';
      statusEl.hidden = false;
      statusEl.textContent = snap.loginSkipped
        ? '尚未登录。先在“首页”步骤登录，这里会显示原始小程序页面。'
        : (snap.error || '当前没有打开的页面');
      return;
    }
    pageScroll.style.visibility = 'visible';
    statusEl.hidden = true;
    if (customNav) {
      navEl.hidden = true;
    } else {
      navEl.hidden = false;
      navEl.style.background = (page.nav && page.nav.backgroundColor) || '#ffffff';
      navEl.style.color = (page.nav && page.nav.frontColor) || '#000000';
      navTitle.textContent = (page.nav && page.nav.title) || win.navigationBarTitleText || '';
      navBack.hidden = !page.canGoBack;
    }
    const tb = snap.ui && snap.ui.tabBar;
    if (tb && tb.visible) {
      tabbarEl.hidden = false;
      tabbarEl.style.background = tb.backgroundColor || '#fff';
      tabbarEl.style.color = tb.color || '#8a8a8a';
      tabbarEl.innerHTML = '';
      tb.list.forEach((item, index) => {
        const btn = el('button');
        btn.className = 'dsh-tabbar-item' + (index === tb.selected ? ' active' : '');
        btn.dataset.tab = String(index);
        btn.style.color = index === tb.selected ? (tb.selectedColor || '#2c2c2c') : (tb.color || '#8a8a8a');
        const data = index === tb.selected ? (item.selectedIconData || item.iconData) : item.iconData;
        if (data) {
          const img = el('img');
          img.src = data.startsWith('data:') ? data : 'data:image/png;base64,' + data;
          btn.appendChild(img);
        }
        const text = el('span');
        text.textContent = item.text || '';
        btn.appendChild(text);
        tabbarEl.appendChild(btn);
      });
    } else {
      tabbarEl.hidden = true;
    }
    const modal = snap.ui && snap.ui.modal;
    if (modal) {
      state.modalId = modal.id;
      modalEl.hidden = false;
      modalTitle.textContent = modal.title || '';
      modalContent.textContent = modal.content || '';
      modalTitle.style.display = modal.title ? '' : 'none';
      modalContent.style.display = modal.content ? '' : 'none';
      modalActions.innerHTML = '';
      if (modal.showCancel !== false) {
        const cancel = el('button');
        cancel.className = 'cancel';
        cancel.dataset.action = 'cancel';
        cancel.textContent = modal.cancelText || '取消';
        cancel.style.color = modal.cancelColor || '';
        modalActions.appendChild(cancel);
      }
      const confirm = el('button');
      confirm.dataset.action = 'confirm';
      confirm.textContent = modal.confirmText || '确定';
      confirm.style.color = modal.confirmColor || '';
      modalActions.appendChild(confirm);
    } else {
      modalEl.hidden = true;
    }
    const loading = snap.ui && snap.ui.loading;
    if (loading) {
      loadingEl.hidden = false;
      loadingTitle.textContent = loading.title || '';
    } else {
      loadingEl.hidden = true;
    }
    const toast = snap.ui && snap.ui.toast;
    if (toast) {
      toastEl.hidden = false;
      toastEl.textContent = toast.title || '';
    } else {
      toastEl.hidden = true;
    }
    pullIndicator.hidden = !(snap.ui && snap.ui.pullRefreshing);
  }

  function applySnapshot(snap) {
    if (!snap || typeof snap !== 'object') return;
    const key = JSON.stringify(snap);
    if (key === state.key) return;
    state.key = key;
    state.snapshot = snap;
    for (const p of snap.styles || []) {
      if (state.styles.has(p)) continue;
      state.styles.add(p);
      const fn = window.__wxAppCode__ && window.__wxAppCode__[p + '.wxss'];
      if (typeof fn === 'function') {
        try { fn(); } catch (e) {}
      }
    }
    const treeKey = JSON.stringify({ path: snap.path, tree: snap.tree });
    if (treeKey !== state.treeKey) {
      const pathChanged = state.path !== snap.path;
      state.treeKey = treeKey;
      state.path = snap.path || '';
      const scrollTop = pathChanged ? 0 : pageScroll.scrollTop;
      const next = el('div');
      next.appendChild(renderNode(snap.tree, snap) || document.createDocumentFragment());
      reconcileChildren(appEl, next);
      pageScroll.scrollTop = scrollTop;
    }
    renderChrome(snap);
  }

  function reconcileChildren(parent, nextParent) {
    const next = Array.from(nextParent.childNodes);
    for (let i = 0; i < next.length; i++) {
      const incoming = next[i];
      const current = parent.childNodes[i];
      if (!current) {
        parent.appendChild(incoming);
        continue;
      }
      const merged = reconcileNode(current, incoming);
      if (merged !== current) parent.replaceChild(merged, current);
    }
    while (parent.childNodes.length > next.length) parent.removeChild(parent.lastChild);
  }

  function reconcileNode(current, incoming) {
    if (current.nodeType !== incoming.nodeType) return incoming;
    if (current.nodeType !== 1) {
      if (current.nodeValue !== incoming.nodeValue) current.nodeValue = incoming.nodeValue;
      return current;
    }
    if (current.tagName !== incoming.tagName) return incoming;
    if (current.tagName === 'WX-INPUT' || current.tagName === 'WX-TEXTAREA') {
      return current.contains(document.activeElement) ? current : incoming;
    }
    for (const attr of Array.from(current.attributes)) {
      if (!incoming.hasAttribute(attr.name)) current.removeAttribute(attr.name);
    }
    for (const attr of Array.from(incoming.attributes)) {
      if (current.getAttribute(attr.name) !== attr.value) current.setAttribute(attr.name, attr.value);
    }
    reconcileChildren(current, incoming);
    return current;
  }

  async function post(path, body) {
    try {
      const res = await fetch(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body || {}),
      });
      const data = await res.json().catch(() => ({}));
      if (data && data.tree !== undefined) applySnapshot(data);
      return data;
    } catch (e) {
      return null;
    }
  }

  async function refresh() {
    if (state.busy) return;
    state.busy = true;
    try {
      const res = await fetch('/api/shell/view', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || ('shell 返回 ' + res.status));
      applySnapshot(data);
    } catch (e) {
      if (!state.snapshot) {
        statusEl.hidden = false;
        statusEl.textContent = '连接 shell 失败：' + ((e && e.message) || e);
      }
    } finally {
      state.busy = false;
    }
  }

  function nidPath(target) {
    const out = [];
    let cur = target;
    while (cur && cur !== screenEl) {
      if (cur.getAttribute) {
        const nid = cur.getAttribute('data-nid');
        if (nid) out.push(Number(nid));
      }
      cur = cur.parentElement;
    }
    return out;
  }

  function touchList(list) {
    return Array.from(list || []).map((t) => ({
      identifier: t.identifier,
      clientX: t.clientX,
      clientY: t.clientY,
      pageX: t.pageX,
      pageY: t.pageY,
    }));
  }

  function sendEvent(type, target, detail, extra) {
    const path = nidPath(target);
    if (!path.length) return;
    return post('/api/shell/event', Object.assign({ type, path, detail: detail || {} }, extra || {}));
  }

  function sendTap(target) {
    const sw = target && target.closest ? target.closest('wx-switch') : null;
    if (sw && pageScroll.contains(sw)) {
      const checked = sw.getAttribute('data-checked') === 'true';
      sendEvent('change', sw, { value: !checked });
      return;
    }
    sendEvent('tap', target, {});
  }

  pageScroll.addEventListener('click', (e) => {
    sendTap(e.target);
  });

  pageScroll.addEventListener('input', (e) => {
    const target = e.target;
    if (!target || !('value' in target)) return;
    sendEvent('input', target, { value: target.value });
  });

  pageScroll.addEventListener('change', (e) => {
    const target = e.target;
    if (!target) return;
    if (target.tagName === 'INPUT' && target.type === 'checkbox') {
      sendEvent('change', target, { value: target.checked });
    } else if ('value' in target) {
      sendEvent('change', target, { value: target.value });
    }
  });

  pageScroll.addEventListener('focusin', (e) => {
    const target = e.target;
    sendEvent('focus', target, { value: target && target.value });
  });

  pageScroll.addEventListener('focusout', (e) => {
    const target = e.target;
    sendEvent('blur', target, { value: target && target.value });
  });

  pageScroll.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const target = e.target;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
      sendEvent('confirm', target, { value: target.value });
    }
  });

  pageScroll.addEventListener('transitionend', (e) => {
    sendEvent('transitionend', e.target, { propertyName: e.propertyName, elapsedTime: e.elapsedTime });
  });

  for (const type of ['play', 'pause', 'ended', 'timeupdate', 'waiting', 'canplay', 'loadedmetadata', 'error']) {
    pageScroll.addEventListener(type, (e) => {
      const target = e.target;
      if (!target || target.tagName !== 'VIDEO') return;
      const detail = type === 'timeupdate' || type === 'loadedmetadata'
        ? { currentTime: target.currentTime, duration: target.duration }
        : {};
      sendEvent(type, target, detail);
    }, true);
  }

  for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) {
    pageScroll.addEventListener(type, (e) => {
      if (type === 'touchstart') {
        const page = state.snapshot && state.snapshot.page;
        const enabled = !!(page && page.window && page.window.enablePullDownRefresh);
        state.pullStartY = enabled && pageScroll.scrollTop <= 0 && e.touches && e.touches[0] ? e.touches[0].clientY : null;
        state.pullTriggered = false;
      } else if (type === 'touchmove') {
        if (state.pullStartY !== null && !state.pullTriggered && e.touches && e.touches[0]) {
          if (e.touches[0].clientY - state.pullStartY > 70 && pageScroll.scrollTop <= 0) {
            state.pullTriggered = true;
            post('/api/shell/pull-refresh', {});
          }
        }
      } else {
        state.pullStartY = null;
        state.pullTriggered = false;
      }
      sendEvent(type, e.target, {}, { touches: touchList(e.touches), changedTouches: touchList(e.changedTouches) });
    }, { passive: true });
  }

  const TOUCH_SLOP = 8;
  let touchPress = null;
  function clearTouchPress() {
    if (touchPress) {
      clearTimeout(touchPress.timer);
      touchPress = null;
    }
  }
  function fireLongpress(press) {
    const target = document.elementFromPoint(press.x, press.y) || press.target;
    if (target) sendEvent('longpress', target, {});
  }
  pageScroll.addEventListener('touchstart', (e) => {
    clearTouchPress();
    const t = e.touches && e.touches[0];
    if (!t) return;
    touchPress = { x: t.clientX, y: t.clientY, target: e.target, timer: 0 };
    touchPress.timer = setTimeout(() => { if (touchPress) fireLongpress(touchPress); }, 350);
  }, { passive: true });
  pageScroll.addEventListener('touchmove', (e) => {
    if (!touchPress) return;
    const t = e.touches && e.touches[0];
    if (t && Math.hypot(t.clientX - touchPress.x, t.clientY - touchPress.y) > TOUCH_SLOP) clearTouchPress();
  }, { passive: true });
  pageScroll.addEventListener('touchend', clearTouchPress, { passive: true });
  pageScroll.addEventListener('touchcancel', clearTouchPress, { passive: true });

  navBack.addEventListener('click', () => {
    post('/api/shell/back', {});
  });

  tabbarEl.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-tab]');
    if (!btn) return;
    post('/api/shell/tabbar', { index: Number(btn.dataset.tab) });
  });

  modalActions.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    post('/api/shell/modal', { id: state.modalId, confirm: btn.dataset.action === 'confirm' });
  });

  setInterval(refresh, 400);
  refresh();
})();
