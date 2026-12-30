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
    if (node.nid !== undefined) wrap.setAttribute('data-nid', String(node.nid));
    const map = el('div');
    map.className = 'dsh-map';
    wrap.appendChild(map);
    if (node.children && node.children.length) {
      const layer = el('div');
      layer.className = 'dsh-map-overlay';
      for (const child of node.children) {
        const d = renderNode(child, snapshot);
        if (d) layer.appendChild(d);
      }
      wrap.appendChild(layer);
    }
    return wrap;
  }

  const maps = new Map();
  const DEFAULT_MARKER = 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="28" height="36" viewBox="0 0 28 36"><path d="M14 1C6.8 1 1 6.8 1 14c0 9.5 13 21 13 21s13-11.5 13-21C27 6.8 21.2 1 14 1z" fill="#07c160" stroke="#fff" stroke-width="2"/><circle cx="14" cy="14" r="5" fill="#fff"/></svg>');

  function mapEscape(text) {
    return String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function mapColor(value, fallback) {
    const text = String(value || '').trim();
    if (!text) return { color: fallback, opacity: 1 };
    const hex = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(text);
    if (hex) {
      let h = hex[1];
      if (h.length === 3) h = h.split('').map((c) => c + c).join('');
      if (h.length === 8) return { color: '#' + h.slice(0, 6), opacity: parseInt(h.slice(6), 16) / 255 };
      return { color: '#' + h, opacity: 1 };
    }
    const rgb = /^rgba?\(([^)]+)\)$/i.exec(text);
    if (rgb) {
      const parts = rgb[1].split(',').map((s) => Number(s.trim()));
      if (parts.length >= 3 && parts.slice(0, 3).every(Number.isFinite)) {
        const alpha = parts.length > 3 && Number.isFinite(parts[3]) ? parts[3] : 1;
        return { color: 'rgb(' + parts.slice(0, 3).join(',') + ')', opacity: Math.max(0, Math.min(1, alpha)) };
      }
    }
    return { color: text, opacity: 1 };
  }

  function mapPoint(p) {
    if (!p) return null;
    const latitude = Number(p.latitude);
    const longitude = Number(p.longitude);
    return Number.isFinite(latitude) && Number.isFinite(longitude) ? [latitude, longitude] : null;
  }

  function mapPoints(list) {
    return (Array.isArray(list) ? list : []).map(mapPoint).filter(Boolean);
  }

  function mapFeatureBounds(a) {
    const points = [];
    for (const m of a.markers || []) { const p = mapPoint(m); if (p) points.push(p); }
    for (const pl of a.polyline || []) for (const p of mapPoints(pl.points)) points.push(p);
    for (const c of a.circles || []) { const p = mapPoint(c); if (p) points.push(p); }
    return points.length ? L.latLngBounds(points) : null;
  }

  function mapNodes(tree) {
    const out = [];
    const walk = (node) => {
      if (!node || typeof node !== 'object') return;
      if (node.tag === 'wx-map') out.push(node);
      for (const child of node.children || []) if (child && typeof child === 'object') walk(child);
    };
    walk(tree);
    return out;
  }

  function scheduleMapReport(entry) {
    if (!entry.ready) return;
    if (entry.reportTimer) clearTimeout(entry.reportTimer);
    entry.reportTimer = setTimeout(() => {
      entry.reportTimer = null;
      const center = entry.map.getCenter();
      const bounds = entry.map.getBounds();
      post('/api/shell/map', {
        id: entry.id,
        path: state.path || undefined,
        latitude: center.lat,
        longitude: center.lng,
        scale: entry.map.getZoom(),
        region: {
          southwest: { latitude: bounds.getSouth(), longitude: bounds.getWest() },
          northeast: { latitude: bounds.getNorth(), longitude: bounds.getEast() },
        },
      });
    }, 120);
  }

  function disposeMap(entry) {
    if (entry.reportTimer) clearTimeout(entry.reportTimer);
    if (entry.resizeObserver) entry.resizeObserver.disconnect();
    if (entry.attribution) entry.attribution.remove();
    try { entry.map.remove(); } catch (e) {}
  }

  function createMapEntry(key, id, element) {
    const container = element.querySelector('.dsh-map');
    const map = L.map(container, {
      zoomControl: false,
      attributionControl: false,
      preferCanvas: true,
      minZoom: 3,
      maxZoom: 19,
    });
    for (const [name, zIndex] of [['dsh-circles', 410], ['dsh-lines', 420], ['dsh-location', 640]]) {
      map.createPane(name);
      map.getPane(name).style.zIndex = String(zIndex);
    }
    const street = L.tileLayer('https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}', {
      subdomains: '1234',
      maxZoom: 19,
      maxNativeZoom: 18,
      attribution: '© 高德地图',
    });
    const satellite = L.tileLayer('https://webst0{s}.is.autonavi.com/appmaptile?style=6&x={x}&y={y}&z={z}', {
      subdomains: '1234',
      maxZoom: 19,
      maxNativeZoom: 18,
      attribution: '© 高德地图',
    });
    street.addTo(map);
    const entry = {
      key,
      id,
      element,
      container,
      map,
      street,
      satellite,
      satelliteOn: false,
      seq: 0,
      nodeKey: '',
      markersKey: '',
      linesKey: '',
      circlesKey: '',
      locationKey: '',
      ready: false,
      reportTimer: null,
      resizeObserver: null,
      attribution: null,
    };
    entry.circlesLayer = L.layerGroup().addTo(map);
    entry.linesLayer = L.layerGroup().addTo(map);
    entry.markersLayer = L.layerGroup().addTo(map);
    entry.locationLayer = L.layerGroup().addTo(map);
    entry.attribution = el('div');
    entry.attribution.className = 'dsh-map-attrib';
    entry.attribution.textContent = '© 高德地图';
    container.appendChild(entry.attribution);
    map.on('moveend zoomend', () => scheduleMapReport(entry));
    if (typeof ResizeObserver !== 'undefined') {
      entry.resizeObserver = new ResizeObserver(() => {
        entry.map.invalidateSize();
        scheduleMapReport(entry);
      });
      entry.resizeObserver.observe(container);
    }
    return entry;
  }

  function applyMapView(entry, node, snapshot) {
    const a = node.attr || {};
    const published = (snapshot.ui && snapshot.ui.mapViews && snapshot.ui.mapViews[entry.id]) || {};
    const seq = Number(published.seq) || 0;
    const command = seq > entry.seq;
    if (command) entry.seq = seq;
    const center = mapPoint(a);
    const scale = Number(a.scale);
    const nodeKey = [a.latitude, a.longitude, a.scale].join('|');
    const nodeChanged = nodeKey !== entry.nodeKey;
    if (nodeChanged) entry.nodeKey = nodeKey;
    if (command) {
      if (Array.isArray(published.includePoints)) {
        const points = mapPoints(published.includePoints);
        if (points.length > 1) {
          const padding = Array.isArray(published.padding) ? published.padding.map(Number) : [];
          const pad = (i) => (Number.isFinite(padding[i]) ? padding[i] : 0);
          entry.map.fitBounds(L.latLngBounds(points), {
            paddingTopLeft: [pad(3), pad(0)],
            paddingBottomRight: [pad(1), pad(2)],
            maxZoom: 19,
            animate: false,
          });
        } else if (points.length === 1) {
          const zoom = Number.isFinite(Number(published.scale)) ? Number(published.scale) : (Number.isFinite(scale) ? scale : 16);
          entry.map.setView(points[0], zoom, { animate: false });
        }
      } else if (center) {
        const zoom = Number.isFinite(Number(published.scale)) ? Number(published.scale) : (Number.isFinite(scale) ? scale : 16);
        entry.map.setView(center, zoom, { animate: false });
      }
    } else if (nodeChanged) {
      let target = center;
      if (!target || (target[0] === 0 && target[1] === 0)) {
        const loc = snapshot.location;
        if (loc && Number.isFinite(Number(loc.latitude)) && Number.isFinite(Number(loc.longitude))) {
          target = [Number(loc.latitude), Number(loc.longitude)];
        }
      }
      const zoom = Number.isFinite(scale) ? Math.max(3, Math.min(20, scale)) : 16;
      if (target) {
        entry.map.setView(target, zoom, { animate: false });
      } else {
        const bounds = mapFeatureBounds(a);
        if (bounds) entry.map.fitBounds(bounds, { maxZoom: 19, animate: false });
      }
    }
  }

  function updateMapEntry(entry, node, snapshot) {
    const a = node.attr || {};
    applyMapView(entry, node, snapshot);
    const satelliteOn = a.enableSatellite === true || a.enableSatellite === 'true' || a.enableSatellite === 1;
    if (satelliteOn !== entry.satelliteOn) {
      if (satelliteOn) {
        entry.map.removeLayer(entry.street);
        entry.satellite.addTo(entry.map);
      } else {
        entry.map.removeLayer(entry.satellite);
        entry.street.addTo(entry.map);
      }
      entry.satelliteOn = satelliteOn;
    }
    const markers = Array.isArray(a.markers) ? a.markers : [];
    const markersKey = JSON.stringify(markers);
    if (markersKey !== entry.markersKey) {
      entry.markersKey = markersKey;
      entry.markersLayer.clearLayers();
      for (const m of markers) {
        const point = mapPoint(m);
        if (!point) continue;
        const width = Number(m.width) || 28;
        const height = Number(m.height) || 36;
        const icon = L.icon({
          iconUrl: m.iconPath ? assetSrc(m.iconPath) : DEFAULT_MARKER,
          iconSize: [width, height],
          iconAnchor: [width / 2, height],
        });
        const marker = L.marker(point, { icon, zIndexOffset: Number(m.zIndex) || 0 });
        if (m.callout && m.callout.content) {
          const callout = m.callout;
          const content = '<span style="color:' + mapColor(callout.color, '#000').color + ';font-size:' + (Number(callout.fontSize) || 12) + 'px">' +
            mapEscape(callout.content) + '</span>';
          const anchorY = Number(callout.anchorY) || 0;
          marker.bindTooltip(content, {
            permanent: callout.display !== 'BYCLICK',
            direction: 'top',
            offset: [0, -height + anchorY],
            className: 'dsh-map-callout',
            opacity: 1,
            interactive: false,
          });
        }
        entry.markersLayer.addLayer(marker);
      }
    }
    const lines = Array.isArray(a.polyline) ? a.polyline : [];
    const linesKey = JSON.stringify(lines);
    if (linesKey !== entry.linesKey) {
      entry.linesKey = linesKey;
      entry.linesLayer.clearLayers();
      for (const pl of lines) {
        const points = mapPoints(pl.points);
        if (points.length < 2) continue;
        const width = Number(pl.width) || 6;
        const color = mapColor(pl.color, '#07c160');
        const borderWidth = Number(pl.borderWidth) || 0;
        if (borderWidth > 0 && pl.borderColor) {
          entry.linesLayer.addLayer(L.polyline(points, {
            pane: 'dsh-lines',
            color: mapColor(pl.borderColor, '#fff').color,
            weight: width + borderWidth * 2,
            opacity: 1,
            interactive: false,
          }));
        }
        entry.linesLayer.addLayer(L.polyline(points, {
          pane: 'dsh-lines',
          color: color.color,
          weight: width,
          opacity: color.opacity,
          dashArray: pl.dottedLine ? '6 6' : null,
          lineJoin: 'round',
          lineCap: 'round',
          interactive: false,
        }));
      }
    }
    const circles = Array.isArray(a.circles) ? a.circles : [];
    const circlesKey = JSON.stringify(circles);
    if (circlesKey !== entry.circlesKey) {
      entry.circlesKey = circlesKey;
      entry.circlesLayer.clearLayers();
      for (const c of circles) {
        const point = mapPoint(c);
        if (!point) continue;
        const stroke = mapColor(c.color, '#007aff');
        const fill = mapColor(c.fillColor, stroke.color);
        entry.circlesLayer.addLayer(L.circle(point, {
          pane: 'dsh-circles',
          radius: Number(c.radius) || 0,
          color: stroke.color,
          opacity: stroke.opacity,
          weight: Number(c.strokeWidth) || 1,
          fillColor: fill.color,
          fillOpacity: c.fillColor ? fill.opacity : 0,
          interactive: false,
        }));
      }
    }
    const showLocation = a.showLocation === true || a.showLocation === 'true' || a.showLocation === 1;
    const loc = snapshot.location && mapPoint(snapshot.location);
    const locationPoint = showLocation ? (loc || center) : null;
    const locationKey = locationPoint ? locationPoint[0].toFixed(6) + ',' + locationPoint[1].toFixed(6) : '';
    if (locationKey !== entry.locationKey) {
      entry.locationKey = locationKey;
      entry.locationLayer.clearLayers();
      if (locationPoint) {
        entry.locationLayer.addLayer(L.circleMarker(locationPoint, {
          pane: 'dsh-location',
          radius: 18,
          color: 'transparent',
          fillColor: '#1a73e8',
          fillOpacity: 0.16,
          interactive: false,
        }));
        entry.locationLayer.addLayer(L.circleMarker(locationPoint, {
          pane: 'dsh-location',
          radius: 7,
          color: '#fff',
          opacity: 1,
          weight: 2,
          fillColor: '#1a73e8',
          fillOpacity: 1,
          interactive: false,
        }));
      }
    }
    if (!entry.ready) {
      entry.ready = true;
      entry.map.invalidateSize();
      scheduleMapReport(entry);
    }
  }

  function syncMaps(snapshot) {
    if (!snapshot || !snapshot.tree) return;
    const alive = new Set();
    for (const node of mapNodes(snapshot.tree)) {
      const a = node.attr || {};
      const key = a.id ? 'id:' + String(a.id) : 'nid:' + node.nid;
      const element = appEl.querySelector('wx-map[data-nid="' + node.nid + '"]');
      if (!element) continue;
      let entry = maps.get(key);
      if (entry && entry.element !== element) {
        disposeMap(entry);
        maps.delete(key);
        entry = null;
      }
      if (!entry) {
        if (typeof L === 'undefined') {
          const box = element.querySelector('.dsh-map');
          if (box) box.textContent = 'Leaflet 未加载';
          continue;
        }
        entry = createMapEntry(key, String(a.id || 'map'), element);
        maps.set(key, entry);
      }
      alive.add(key);
      updateMapEntry(entry, node, snapshot);
    }
    for (const [key, entry] of Array.from(maps)) {
      if (!alive.has(key)) {
        disposeMap(entry);
        maps.delete(key);
      }
    }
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
    syncMaps(snap);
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
    if (current.classList && current.classList.contains('dsh-map')) return current;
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
