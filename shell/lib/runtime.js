const fs = require('fs');
const path = require('path');
const { Loader, loadTemplates } = require('./loader');
const scenario = require('./scenario');

const APP_ROOT = path.join(__dirname, '../../app');
const APP_SERVICE = path.join(APP_ROOT, 'app-service.js');
const APP_TEMPLATES = path.join(APP_ROOT, 'app-wxss.js');
const APP_CONFIG = path.join(APP_ROOT, 'app-config.json');
const TAB_BAR_HEIGHT = 50;

function clone(value) {
  if (value === undefined) return undefined;
  try { return structuredClone(value); } catch (e) { return value; }
}

function stripJs(id) {
  return String(id || '').replace(/\.js$/, '');
}

function currentModule() {
  const stack = global.__wxModuleStack;
  return stack && stack.length ? stack[stack.length - 1] : '';
}

function normalizeRoute(value) {
  let s = String(value || '').split('?')[0].trim();
  if (!s) return '';
  s = s.replace(/^\/+/, '').replace(/\.html$/, '');
  return s;
}

function splitQuery(url) {
  const raw = String(url || '');
  const i = raw.indexOf('?');
  const p = i >= 0 ? raw.slice(0, i) : raw;
  const query = {};
  if (i >= 0) {
    for (const part of raw.slice(i + 1).split('&')) {
      if (!part) continue;
      const [k, v = ''] = part.split('=');
      try { query[decodeURIComponent(k)] = decodeURIComponent(v); } catch (e) { query[k] = v; }
    }
  }
  return { p, query };
}

function resolveRoute(currentRoute, url) {
  const { p, query } = splitQuery(url);
  if (!p) return { route: '', query };
  if (p.startsWith('/')) return { route: normalizeRoute(p), query };
  if (p.startsWith('.')) {
    const base = path.posix.dirname(currentRoute);
    return { route: normalizeRoute(path.posix.join(base, p)), query };
  }
  return { route: normalizeRoute(p), query };
}

function parseEventAttr(key) {
  if (typeof key !== 'string') return null;
  const isCatch = key.startsWith('catch');
  if (!isCatch && !key.startsWith('bind')) return null;
  let name = key.slice(isCatch ? 5 : 4);
  if (name.startsWith(':')) name = name.slice(1);
  if (!name) return null;
  return { name, catch: isCatch };
}

function toDataset(attrs) {
  const dataset = {};
  for (const key of Object.keys(attrs || {})) {
    if (!key.startsWith('data-')) continue;
    const name = key.slice(5).replace(/-([a-zA-Z])/g, (_, c) => c.toUpperCase());
    dataset[name] = attrs[key];
  }
  return dataset;
}

function rpxStyle(style) {
  if (typeof style !== 'string' || !style.includes('rpx')) return style;
  return style.replace(/(-?\d*\.?\d+)rpx/g, (_, n) => {
    const value = Number(n) / 750 * 390;
    return String(Math.round(value * 100) / 100) + 'px';
  });
}

function setByPath(target, key, value) {
  const tokens = String(key).split(/[.[\]]+/).filter(Boolean).map((p) => (/^\d+$/.test(p) ? Number(p) : p));
  if (!tokens.length) return;
  let cur = target;
  for (let i = 0; i < tokens.length - 1; i++) {
    const tok = tokens[i];
    const next = tokens[i + 1];
    if (cur[tok] === null || typeof cur[tok] !== 'object') cur[tok] = typeof next === 'number' ? [] : {};
    cur = cur[tok];
  }
  cur[tokens[tokens.length - 1]] = value;
}

function getByPath(target, key) {
  const tokens = String(key).split(/[.[\]]+/).filter(Boolean);
  let cur = target;
  for (const tok of tokens) {
    if (cur === null || cur === undefined) return undefined;
    cur = cur[tok];
  }
  return cur;
}

function eachFunction(value, fn) {
  if (Array.isArray(value)) { for (const v of value) eachFunction(v, fn); return; }
  if (typeof value === 'function') fn(value);
}

function applyExternalClasses(value, map) {
  if (!map) return value;
  const names = Object.keys(map);
  if (!names.length) return value;
  return String(value).split(/\s+/).filter(Boolean).map((token) => {
    return Object.prototype.hasOwnProperty.call(map, token) ? map[token] : token;
  }).filter(Boolean).join(' ');
}

function mergeConfigList(list) {
  const out = {
    data: {}, properties: {}, methods: {}, observers: {}, externalClasses: [], options: {},
    relations: {},
    created: [], attached: [], ready: [], detached: [],
  };
  const mergeOne = (cfg) => {
    if (!cfg || typeof cfg !== 'object') return;
    if (Array.isArray(cfg.behaviors)) {
      for (const b of cfg.behaviors) {
        if (typeof b === 'string') continue;
        mergeOne(b);
      }
    }
    for (const [k, v] of Object.entries(cfg.data || {})) out.data[k] = v;
    for (const [k, v] of Object.entries(cfg.properties || {})) out.properties[k] = v;
    for (const [k, v] of Object.entries(cfg.methods || {})) out.methods[k] = v;
    for (const [k, v] of Object.entries(cfg.observers || {})) {
      if (!out.observers[k]) out.observers[k] = [];
      eachFunction(v, (f) => out.observers[k].push(f));
    }
    for (const key of ['created', 'attached', 'ready', 'detached', 'error']) {
      if (key === 'error') continue;
      eachFunction(cfg[key], (f) => out[key].push(f));
    }
    if (cfg.lifetimes && typeof cfg.lifetimes === 'object') {
      for (const key of ['created', 'attached', 'ready', 'detached']) {
        eachFunction(cfg.lifetimes[key], (f) => out[key].push(f));
      }
    }
    if (Array.isArray(cfg.externalClasses)) out.externalClasses.push(...cfg.externalClasses);
    if (cfg.options) Object.assign(out.options, cfg.options);
    if (cfg.relations) Object.assign(out.relations, cfg.relations);
  };
  for (const cfg of list) mergeOne(cfg);
  return out;
}

function propertyType(def) {
  if (def === null) return null;
  if (typeof def === 'function') return def;
  if (def && typeof def === 'object') return def.type;
  return undefined;
}

function propertyDefault(def) {
  if (def && typeof def === 'object') {
    if (Object.prototype.hasOwnProperty.call(def, 'value')) return clone(def.value);
    if (Object.prototype.hasOwnProperty.call(def, 'default')) return clone(def.default);
  }
  const type = propertyType(def);
  if (Array.isArray(type)) return propertyDefault({ type: type[0] });
  if (type === String) return '';
  if (type === Number) return 0;
  if (type === Boolean) return false;
  if (type === Array) return [];
  if (type === Object) return null;
  return null;
}

function convertProp(def, value) {
  const type = propertyType(def);
  if (type === Boolean) {
    if (typeof value === 'string') return value !== 'false' && value !== '0' && value !== '';
    return !!value;
  }
  if (type === Number) {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
  }
  if (type === String) return value === undefined || value === null ? '' : String(value);
  if (type === Array) {
    if (Array.isArray(value)) return value;
    if (typeof value === 'string') { try { const v = JSON.parse(value); return Array.isArray(v) ? v : []; } catch (e) { return []; } }
    return [];
  }
  if (type === Object) {
    if (value && typeof value === 'object') return value;
    if (typeof value === 'string') { try { return JSON.parse(value); } catch (e) { return null; } }
    return null;
  }
  return value;
}

function normalizeSelector(selector) {
  const s = String(selector || '').trim();
  if (s.startsWith('#')) return { id: s.slice(1) };
  if (s.startsWith('.')) return { cls: s.slice(1) };
  return { tag: s };
}

class MiniApp {
  constructor(phone) {
    this.phone = phone;
    this.runtime = phone.runtime;
    this.logger = phone.logger || console;
    this.appConfig = JSON.parse(fs.readFileSync(APP_CONFIG, 'utf8'));
    const pages = [APP_SERVICE];
    const templates = [APP_TEMPLATES];
    for (const sub of this.appConfig.subPackages || []) {
      const dir = path.join(APP_ROOT, sub.root);
      if (!fs.existsSync(path.join(dir, 'app-service.js'))) continue;
      pages.push(path.join(dir, 'app-service.js'));
      for (const name of fs.readdirSync(dir).sort()) {
        if (/^chunk_\d+\.appservice\.js$/.test(name)) pages.push(path.join(dir, name));
      }
      templates.push(path.join(dir, 'page-frame.js'));
    }
    this.loader = new Loader(pages);
    this.templates = loadTemplates(templates);
    this.tabRoutes = (this.appConfig.tabBar && this.appConfig.tabBar.list || []).map((i) => normalizeRoute(i.pagePath));
    this.pageDefs = new Map();
    this.componentDefs = new Map();
    this.componentMerged = new Map();
    this.appDef = null;
    this.app = { globalData: {} };
    this.pageId = 0;
    this.componentId = 0;
    this.tabPages = new Map();
    this.stack = [];
    this.current = null;
    this.componentInstances = new Map();
    this.visitedComponents = new Set();
    this.tree = null;
    this.nodes = new Map();
    this.nextNid = 1;
    this.revision = 0;
    this.dirty = false;
    this.rendering = false;
    this.interactive = false;
    this.renderTimer = null;
    this.pageCallbacks = new Map();
    this.readyQueue = [];
    this.ui = {
      modal: null,
      modalQueue: [],
      modalId: 0,
      toast: null,
      loading: null,
      pullRefreshing: false,
      lastModal: null,
    };
    this.mapViews = new Map();
    this.mapViewsPage = null;
    this.stylePaths = new Set();
    this.error = null;
    this.installGlobals();
    this.loadApp();
  }

  installGlobals() {
    global.Page = (config) => {
      const route = normalizeRoute(stripJs(currentModule()));
      if (route) this.pageDefs.set(route, config);
      global.__capturedPage = config;
    };
    global.Component = (config) => {
      const id = normalizeRoute(stripJs(currentModule()));
      if (id) this.componentDefs.set(id, config);
      global.__capturedComponent = config;
    };
    global.Behavior = (config) => config;
    global.App = (config) => { this.appDef = config; };
    global.getApp = () => this.app;
    global.getCurrentPages = () => this.stack.slice();
  }

  loadApp() {
    try {
      this.loader.require('app.js');
    } catch (e) {
      this.logger.error && this.logger.error('加载 app.js 失败:', e && e.message || e);
    }
    if (this.appDef) {
      const inst = {};
      for (const [k, v] of Object.entries(this.appDef)) {
        inst[k] = typeof v === 'function' ? v.bind(inst) : v;
      }
      inst.globalData = inst.globalData || {};
      this.app = inst;
    }
    scenario.syncApp(this.app, this.phone);
    scenario.applyAppDefaults(this.app);
    if (this.app && typeof this.app.onLaunch === 'function') {
      try { this.app.onLaunch({ path: scenario.ROUTES.home, query: {}, scene: 1001, shareTicket: '', referrerInfo: {} }); } catch (e) { this.logger.error && this.logger.error('app.onLaunch 失败:', e && e.stack || e); }
    }
  }

  pageUsingComponents(route) {
    const json = this.templates.json(route) || {};
    const using = {};
    for (const [tag, target] of Object.entries(json.usingComponents || {})) {
      using[tag] = this.resolveComponent(target, route);
    }
    return { using, json };
  }

  resolveComponent(target, parentRoute) {
    const t = String(target || '');
    if (t.startsWith('/')) return normalizeRoute(t);
    return normalizeRoute(path.posix.join(path.posix.dirname(parentRoute), t));
  }

  pageWindow(route) {
    const json = this.templates.json(route) || {};
    const pageCfg = (this.appConfig.page || {})[route + '.html'] || {};
    return Object.assign({}, (this.appConfig.global || {}).window || {}, pageCfg.window || {}, json.window || {}, json);
  }

  isTabPage(route) {
    return this.tabRoutes.includes(route);
  }

  createPageInstance(route, options) {
    if (!this.pageDefs.has(route)) this.loader.require(route + '.js');
    const def = this.pageDefs.get(route);
    if (!def) throw new Error('没有找到页面定义: ' + route);
    const page = {
      __id: ++this.pageId,
      __isPage: true,
      route,
      options: options || {},
      __config: this.pageWindow(route),
      __components: [],
      __dirty: false,
      __destroyed: false,
      __ready: false,
      __nav: null,
      __tabBarVisible: true,
      __callbacks: [],
    };
    for (const [k, v] of Object.entries(def)) {
      if (k === 'data') continue;
      page[k] = typeof v === 'function' ? v.bind(page) : v;
    }
    page.data = clone(def.data || {});
    page.setData = (obj, cb) => this.setInstanceData(page, obj, cb);
    page.selectComponent = (selector) => this.selectComponent(page, selector, false)[0] || null;
    page.selectAllComponents = (selector) => this.selectComponent(page, selector, true);
    page.selectViewport = () => this.createSelectorQuery(page);
    page.createSelectorQuery = () => this.createSelectorQuery(page);
    page.createIntersectionObserver = () => this.createIntersectionObserver();
    page.getTabBar = () => null;
    page.getOpenerEventChannel = () => ({ emit() {}, on() {} });
    page.triggerEvent = () => {};
    const win = page.__config || {};
    page.__nav = {
      title: win.navigationBarTitleText || '校园阳光跑',
      frontColor: win.navigationBarTextStyle === 'white' ? '#ffffff' : '#000000',
      backgroundColor: win.navigationBarBackgroundColor || '#ffffff',
    };
    scenario.syncApp(this.app, this.phone);
    this.stack.push(page);
    this.current = page;
    this.callLifecycle(page, 'onLoad', options || {});
    this.callLifecycle(page, 'onShow');
    if (this.current === page && !page.__destroyed) {
      try { this.renderCurrent(); } catch (e) { this.logger.error && this.logger.error('首次渲染失败:', e && e.stack || e); }
    }
    this.callLifecycle(page, 'onReady');
    page.__ready = true;
    return page;
  }

  callLifecycle(instance, name, ...args) {
    const fn = instance && instance[name];
    if (typeof fn !== 'function') return;
    try {
      const value = fn(...args);
      if (value && typeof value.catch === 'function') value.catch((e) => this.logger.error && this.logger.error('[' + (instance.route || instance.__path || '') + '] ' + name + ' 失败:', e && e.stack || e));
    } catch (e) {
      this.logger.error && this.logger.error('[' + (instance.route || instance.__path || '') + '] ' + name + ' 异常:', e && e.stack || e);
    }
  }

  closePage(page) {
    if (!page || page.__destroyed) return;
    this.callLifecycle(page, 'onUnload');
    page.__destroyed = true;
    this.detachPageComponents(page);
    page.__components = [];
    if (this.tabPages.get(page.route) === page) this.tabPages.delete(page.route);
  }

  switchTab(route, options) {
    const target = normalizeRoute(route);
    if (!this.isTabPage(target)) return Promise.reject(new Error('不是 tab 页面: ' + route));
    const prev = this.current;
    if (prev && prev.route !== target) this.callLifecycle(prev, 'onHide');
    for (const page of this.stack) {
      if (!this.isTabPage(page.route)) this.closePage(page);
    }
    const cached = this.tabPages.get(target);
    if (cached) {
      this.stack = [cached];
      this.current = cached;
      this.callLifecycle(cached, 'onShow');
      this.scheduleRender(cached);
      return Promise.resolve(cached);
    }
    const page = this.createPageInstance(target, options || {});
    this.tabPages.set(target, page);
    this.stack = [page];
    this.current = page;
    return Promise.resolve(page);
  }

  navigateTo(url) {
    const from = this.current ? this.current.route : scenario.ROUTES.home;
    const { route, query } = resolveRoute(from, url);
    if (!route) throw new Error('无效的页面地址: ' + url);
    if (this.isTabPage(route)) return this.switchTab(route, query);
    if (this.current) this.callLifecycle(this.current, 'onHide');
    const page = this.createPageInstance(route, query);
    return Promise.resolve(page);
  }

  redirectTo(url) {
    const from = this.current ? this.current.route : scenario.ROUTES.home;
    const { route, query } = resolveRoute(from, url);
    if (!route) throw new Error('无效的页面地址: ' + url);
    if (this.isTabPage(route)) return this.switchTab(route, query);
    const prev = this.current;
    if (prev) {
      this.stack.pop();
      this.closePage(prev);
    }
    const page = this.createPageInstance(route, query);
    return Promise.resolve(page);
  }

  reLaunch(url) {
    const { route, query } = resolveRoute(scenario.ROUTES.home, url);
    if (!route) throw new Error('无效的页面地址: ' + url);
    const pages = this.stack.slice();
    this.stack = [];
    for (const page of pages) {
      this.tabPages.delete(page.route);
      this.closePage(page);
    }
    this.tabPages.clear();
    this.current = null;
    if (this.isTabPage(route)) {
      const page = this.createPageInstance(route, query);
      this.tabPages.set(route, page);
      this.stack = [page];
      return Promise.resolve(page);
    }
    const page = this.createPageInstance(route, query);
    return Promise.resolve(page);
  }

  navigateBack(delta) {
    const n = Math.max(1, Number(delta) || 1);
    while (n > 0 && this.stack.length > 1) {
      const page = this.stack.pop();
      this.closePage(page);
    }
    const prev = this.stack[this.stack.length - 1] || null;
    this.current = prev;
    if (prev) {
      this.callLifecycle(prev, 'onShow');
      this.scheduleRender(prev);
    }
    return Promise.resolve();
  }

  closeAll() {
    const pages = new Set(this.stack.concat(Array.from(this.tabPages.values())));
    this.stack = [];
    this.current = null;
    this.tabPages.clear();
    for (const page of pages) this.closePage(page);
    this.tree = [];
    this.nodes = new Map();
    this.revision++;
  }

  setInstanceData(instance, obj, cb, kind) {
    const ownerPage = this.pageOf(instance);
    if (!obj || typeof obj !== 'object') {
      if (typeof cb === 'function') {
        if (ownerPage) ownerPage.__callbacks.push(cb);
        else setImmediate(cb);
      }
      return;
    }
    const changed = [];
    const olds = {};
    for (const key of Object.keys(obj)) {
      const old = getByPath(instance.data, key);
      const value = obj[key];
      if (Object.is(old, value)) continue;
      olds[key] = old;
      setByPath(instance.data, key, value);
      changed.push(key);
    }
    if (instance.__isComponent && changed.length) this.triggerComponentObservers(instance, changed, olds);
    if (typeof cb === 'function') {
      if (changed.length && ownerPage) ownerPage.__callbacks.push(cb);
      else setImmediate(cb);
    }
    if (changed.length) this.scheduleRender(ownerPage);
  }

  pageOf(instance) {
    if (!instance) return null;
    if (instance.__isPage) return instance;
    let p = instance;
    while (p && !p.__isPage) p = p.__page;
    return p;
  }

  scheduleRender(page) {
    const p = page || this.current;
    if (!p) return;
    p.__dirty = true;
    this.dirty = true;
    if (!this.renderTimer) {
      this.renderTimer = setImmediate(() => {
        this.renderTimer = null;
        try {
          if (this.current && this.current.__dirty) this.renderCurrent();
        } catch (e) {
          this.logger.error && this.logger.error('渲染失败:', e && e.stack || e);
        }
      });
      if (this.renderTimer.unref) this.renderTimer.unref();
    }
  }

  createSelectorQuery(scope) {
    const self = this;
    const q = {
      __scope: scope,
      __ops: [],
      in(instance) { this.__scope = instance; return this; },
      select(selector) { this.__ops.push({ type: 'select', selector }); return this; },
      selectAll(selector) { this.__ops.push({ type: 'selectAll', selector }); return this; },
      selectViewport() { this.__ops.push({ type: 'viewport' }); return this; },
      boundingClientRect(cb) { this.__ops.push({ type: 'rect', cb }); return this; },
      scrollOffset(cb) { this.__ops.push({ type: 'scroll', cb }); return this; },
      size(cb) { this.__ops.push({ type: 'rect', cb }); return this; },
      fields(opts, cb) { this.__ops.push({ type: 'rect', cb }); return this; },
      exec(cb) {
        setImmediate(() => {
          const rect = { top: 0, bottom: 44, left: 0, right: 390, width: 390, height: 44, id: '', dataset: {} };
          const result = [];
          let last = null;
          for (const op of this.__ops) {
            if (op.type === 'select' || op.type === 'selectAll' || op.type === 'viewport') {
              last = op.type;
              continue;
            }
            if (op.type === 'scroll') result.push({ scrollTop: 0, scrollLeft: 0, scrollWidth: 390, scrollHeight: 844 });
            else result.push(last === 'selectAll' ? [Object.assign({}, rect)] : Object.assign({}, rect));
          }
          if (typeof cb === 'function') cb(result);
        });
        return q;
      },
    };
    return q;
  }

  selectComponent(owner, selector, all) {
    if (!owner) return [];
    if (this.current === owner && !this.rendering && (this.dirty || !this.currentTree)) {
      try { this.renderCurrent(); } catch (e) {}
    }
    const match = normalizeSelector(selector);
    const out = [];
    const seen = new Set();
    const visit = (instance) => {
      if (!instance || seen.has(instance)) return;
      seen.add(instance);
      for (const child of instance.__components || []) {
        const host = child.__hostAttrs || {};
        const ok = match.id ? String(host.id || '') === match.id
          : match.cls ? String(host.class || '').split(/\s+/).includes(match.cls)
            : match.tag ? (child.__tag === match.tag || child.__path === match.tag || child.__path === normalizeRoute(match.tag))
              : false;
        if (ok) {
          out.push(child);
          if (!all) return;
        }
        visit(child);
        if (!all && out.length) return;
      }
    };
    visit(owner);
    return all ? out : out.slice(0, 1);
  }

  createIntersectionObserver() {
    const observer = {
      relativeToViewport() { return observer; },
      relativeTo() { return observer; },
      observe() {},
      disconnect() {},
    };
    return observer;
  }

  relationNodes(inst, relationPath) {
    const cfg = inst.__def;
    const relation = cfg && cfg.relations && cfg.relations[relationPath];
    const target = normalizeRoute(path.posix.join(path.posix.dirname(inst.__path), relationPath));
    const type = relation && relation.type || 'ancestor';
    const out = [];
    if (type === 'ancestor') {
      let cur = inst.__relationParent;
      while (cur) {
        if (cur.__path === target) out.push(cur);
        cur = cur.__relationParent;
      }
    } else {
      for (const candidate of this.componentInstances.values()) {
        if (candidate.__path !== target) continue;
        let cur = candidate.__relationParent;
        while (cur && cur !== inst) cur = cur.__relationParent;
        if (cur === inst) out.push(candidate);
      }
    }
    return out;
  }

  createComponentInstance(compPath, cfg, props, listeners, owner, hostAttrs, tagName, instKey) {
    const inst = {
      __id: ++this.componentId,
      __isComponent: true,
      __path: compPath,
      __tag: tagName,
      __hostAttrs: hostAttrs || {},
      __def: cfg,
      __listeners: listeners || {},
      __propDefs: {},
      __page: this.pageOf(owner),
      __relationParent: null,
      __components: [],
      __readyCalled: false,
      __initialObserversDone: false,
      data: clone(cfg.data || {}),
    };
    inst.__propDefs = {};
    for (const [name, def] of Object.entries(cfg.properties || {})) {
      inst.__propDefs[name] = def;
      inst.data[name] = propertyDefault(def);
    }
    for (const [name, fn] of Object.entries(cfg.methods || {})) {
      inst[name] = fn.bind(inst);
    }
    for (const [name, fn] of Object.entries(cfg)) {
      if (['data', 'properties', 'methods', 'observers', 'lifetimes', 'behaviors', 'options', 'externalClasses', 'created', 'attached', 'ready', 'detached', 'relations'].includes(name)) continue;
      if (typeof fn === 'function') inst[name] = fn.bind(inst);
    }
    inst.properties = inst.data;
    inst.setData = (obj, cb) => this.setInstanceData(inst, obj, cb);
    inst.triggerEvent = (name, detail, options) => this.triggerEvent(inst, name, detail, options);
    inst.selectComponent = (selector) => this.selectComponent(inst, selector, false)[0] || null;
    inst.selectAllComponents = (selector) => this.selectComponent(inst, selector, true);
    inst.createSelectorQuery = () => this.createSelectorQuery(inst);
    inst.groupSetData = (cb) => { if (typeof cb === 'function') cb(); };
    inst.createIntersectionObserver = () => this.createIntersectionObserver();
    inst.getRelationNodes = (relationPath) => this.relationNodes(inst, relationPath);
    inst.getOpenerEventChannel = () => ({ emit() {}, on() {} });
    const propNames = [];
    for (const name of Object.keys(props || {})) {
      const def = inst.__propDefs[name];
      if (def === undefined) continue;
      const value = convertProp(def, props[name]);
      inst.data[name] = value;
      if (value !== null && value !== undefined) propNames.push(name);
    }
    inst.__initialProps = propNames;
    for (const name of ['created', 'attached']) {
      for (const fn of cfg[name] || []) {
        try { fn.call(inst); } catch (e) { this.logger.error && this.logger.error('[' + compPath + '] ' + name + ' 异常:', e && e.stack || e); }
      }
    }
    inst.__created = true;
    inst.__instKey = instKey;
    this.componentInstances.set(instKey, inst);
    if (owner) {
      owner.__components = owner.__components || [];
      if (!owner.__components.includes(inst)) owner.__components.push(inst);
    }
    const page = this.pageOf(owner);
    if (page) {
      page.__componentKeys = page.__componentKeys || new Set();
      page.__componentKeys.add(instKey);
    }
    this.readyQueue.push(inst);
    return inst;
  }

  triggerEvent(inst, name, detail, options) {
    const listeners = inst.__listeners && inst.__listeners[name];
    if (!listeners || !listeners.length) return;
    const host = inst.__hostAttrs || {};
    const dataset = toDataset(host);
    const event = {
      type: name,
      timeStamp: Date.now(),
      detail: detail === undefined ? {} : detail,
      target: { id: host.id || '', dataset },
      currentTarget: { id: host.id || '', dataset },
    };
    for (const l of listeners) {
      this.invokeHandler(l.owner, l.handler, event);
    }
    this.scheduleRender(this.current);
  }

  triggerComponentObservers(inst, changedPaths, olds) {
    const cfg = inst.__def || {};
    for (const path of changedPaths) {
      const prop = inst.__propDefs[path.split('.')[0]];
      if (!prop) continue;
      const name = path.split('.')[0];
      const def = prop;
      const oldVal = olds && Object.prototype.hasOwnProperty.call(olds, name) ? olds[name] : undefined;
      const newVal = inst.data[name];
      if (def && typeof def === 'object' && def.observer) {
        this.invokeObserver(inst, def.observer, [newVal, oldVal]);
      }
    }
    this.triggerGlobalObservers(inst, changedPaths);
  }

  triggerInitialObservers(inst) {
    if (inst.__initialObserversDone) return;
    inst.__initialObserversDone = true;
    const names = inst.__initialProps || [];
    for (const name of names) {
      const def = inst.__propDefs[name];
      if (!def) continue;
      if (def && typeof def === 'object' && def.observer) {
        this.invokeObserver(inst, def.observer, [inst.data[name], propertyDefault(def)]);
      }
    }
    this.triggerGlobalObservers(inst, names);
  }

  invokeObserver(inst, observer, values) {
    if (!observer) return;
    if (typeof observer === 'string') {
      const fn = inst[observer];
      if (typeof fn === 'function') {
        try { fn.apply(inst, values); } catch (e) { this.logger.error && this.logger.error('observer ' + observer + ' 异常:', e && e.stack || e); }
      }
      return;
    }
    if (typeof observer === 'function') {
      try { observer.apply(inst, values); } catch (e) { this.logger.error && this.logger.error('observer 异常:', e && e.stack || e); }
    }
  }

  triggerGlobalObservers(inst, changedPaths) {
    const cfg = inst.__def || {};
    for (const [key, fns] of Object.entries(cfg.observers || {})) {
      const raw = String(key).trim();
      if (raw === '**') {
        for (const fn of fns || []) {
          const changed = {};
          for (const p of changedPaths) changed[p] = getByPath(inst.data, p);
          try { fn.call(inst, changed); } catch (e) { this.logger.error && this.logger.error('observer ** 异常:', e && e.stack || e); }
        }
        continue;
      }
      const paths = raw.split(',').map((s) => s.trim()).filter(Boolean);
      const affected = changedPaths.some((cp) => paths.some((p) => cp === p || cp.startsWith(p + '.') || p.startsWith(cp + '.')));
      if (!affected) continue;
      const values = paths.map((p) => getByPath(inst.data, p));
      for (const fn of fns || []) {
        try { fn.call(inst, ...values); } catch (e) { this.logger.error && this.logger.error('observer ' + raw + ' 异常:', e && e.stack || e); }
      }
    }
  }

  detachComponent(inst) {
    if (!inst || inst.__detached) return;
    inst.__detached = true;
    for (const fn of (inst.__def && inst.__def.detached) || []) {
      try { fn.call(inst); } catch (e) { this.logger.error && this.logger.error('detached 异常:', e && e.stack || e); }
    }
  }

  detachPageComponents(page) {
    if (!page || !page.__componentKeys) return;
    for (const key of Array.from(page.__componentKeys)) {
      const inst = this.componentInstances.get(key);
      if (inst) this.detachComponent(inst);
      this.componentInstances.delete(key);
    }
    page.__componentKeys.clear();
  }

  componentJson(compPath) {
    return this.templates.json(compPath) || {};
  }

  componentConfig(compPath) {
    if (this.componentMerged.has(compPath)) return this.componentMerged.get(compPath);
    if (!this.componentDefs.has(compPath)) {
      try { this.loader.require(compPath + '.js'); } catch (e) {
        this.logger.error && this.logger.error('组件模块加载失败 ' + compPath + ':', e && e.message || e);
      }
    }
    const def = this.componentDefs.get(compPath);
    if (!def) return null;
    const merged = mergeConfigList([def]);
    this.componentMerged.set(compPath, merged);
    return merged;
  }

  buildSlotRenderers(rawChildren, parentOwner, parentCtx, path) {
    const groups = {};
    (rawChildren || []).forEach((child, idx) => {
      const slotName = child && typeof child === 'object' && child.attr && child.attr.slot ? String(child.attr.slot) : 'default';
      if (!groups[slotName]) groups[slotName] = [];
      groups[slotName].push({ child, idx });
    });
    const cache = {};
    return (name, relationParent) => {
      const group = groups[name || 'default'] || [];
      if (cache[name || 'default']) return cache[name || 'default'];
      const out = [];
      const ctx = relationParent ? Object.assign({}, parentCtx, { relationParent }) : parentCtx;
      for (const entry of group) {
        const built = this.buildNode(entry.child, parentOwner, ctx, path + '/slot:' + (name || 'default') + ':' + entry.idx);
        this.appendBuilt(out, built);
      }
      cache[name || 'default'] = out;
      return out;
    };
  }

  appendBuilt(out, built) {
    if (built === null || built === undefined || built === false) return;
    if (Array.isArray(built)) { for (const b of built) this.appendBuilt(out, b); return; }
    out.push(built);
  }

  buildNode(raw, owner, ctx, path) {
    if (raw === null || raw === undefined || raw === false) return null;
    if (typeof raw === 'string' || typeof raw === 'number') return String(raw);
    if (typeof raw !== 'object') return String(raw);
    if (raw.tag === 'virtual' || raw.tag === 'wx-page') {
      const out = [];
      const children = raw.children || [];
      for (let i = 0; i < children.length; i++) {
        const built = this.buildNode(children[i], owner, ctx, path + '/' + i);
        this.appendBuilt(out, built);
      }
      return out;
    }
    if (raw.tag === 'wx-slot' || raw.tag === 'slot') {
      const name = raw.attr && raw.attr.name !== undefined ? String(raw.attr.name) : 'default';
      return ctx.slot ? ctx.slot(name) : [];
    }
    if (raw.tag === 'wx-template') {
      return null;
    }
    const attrs = raw.attr || {};
    const tagName = raw.tag;
    const key = tagName && tagName.startsWith('wx-') ? tagName.slice(3) : '';
    const compTarget = key && ctx.using && ctx.using[key];
    if (compTarget) return this.buildComponentNode(raw, compTarget, owner, ctx, path, tagName);
    return this.buildNativeNode(raw, owner, ctx, path, tagName);
  }

  buildNativeNode(raw, owner, ctx, path, tagName) {
    const attrs = raw.attr || {};
    const outAttrs = {};
    const events = [];
    for (const [k, v] of Object.entries(attrs)) {
      const ev = parseEventAttr(k);
      if (ev) {
        if (typeof v === 'string' && v) events.push({ type: ev.name, handler: v, catch: ev.catch });
        continue;
      }
      if (k === 'slot') continue;
      if (v === undefined || typeof v === 'function' || typeof v === 'symbol') continue;
      if (k === 'class') outAttrs[k] = applyExternalClasses(v, ctx.externalClasses);
      else if (k === 'style') outAttrs[k] = rpxStyle(v);
      else outAttrs[k] = v;
    }
    const node = {
      tag: tagName,
      attr: outAttrs,
      nid: this.nextNid++,
    };
    const dataset = toDataset(outAttrs);
    const ownerInst = owner;
    const record = { owner: ownerInst, events: [], dataset, tag: tagName };
    for (const ev of events) {
      record.events.push(ev);
    }
    this.nodes.set(node.nid, record);
    const children = raw.children || [];
    const out = [];
    for (let i = 0; i < children.length; i++) {
      const built = this.buildNode(children[i], owner, ctx, path + '/' + i);
      this.appendBuilt(out, built);
    }
    if (out.length) node.children = out;
    return node;
  }

  buildComponentNode(raw, compPath, owner, ctx, path, tagName) {
    this.stylePaths.add(compPath);
    const attrs = raw.attr || {};
    const cfg = this.componentConfig(compPath);
    const external = {};
    const externalByKey = {};
    for (const name of (cfg && cfg.externalClasses) || []) {
      external[name] = '';
      externalByKey[name] = name;
      const camel = name.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      if (camel !== name) externalByKey[camel] = name;
    }
    const listeners = {};
    const hostAttrs = {};
    const propRaw = {};
    for (const [k, v] of Object.entries(attrs)) {
      const ev = parseEventAttr(k);
      if (ev) {
        if (typeof v === 'string' && v) {
          if (!listeners[ev.name]) listeners[ev.name] = [];
          listeners[ev.name].push({ owner, handler: v, catch: ev.catch });
        }
        continue;
      }
      if (k === 'slot') continue;
      if (Object.prototype.hasOwnProperty.call(externalByKey, k)) {
        const value = v === undefined || v === null ? '' : String(v);
        external[externalByKey[k]] = applyExternalClasses(value, ctx.externalClasses);
        continue;
      }
      if (k === 'class' || k === 'style' || k === 'id' || k.startsWith('data-')) {
        hostAttrs[k] = k === 'class' ? applyExternalClasses(v, ctx.externalClasses) : (k === 'style' ? rpxStyle(v) : v);
        continue;
      }
      if (v === undefined || typeof v === 'function' || typeof v === 'symbol') continue;
      propRaw[k] = v;
    }
    const compJson = this.componentJson(compPath);
    const using = {};
    for (const [tag, target] of Object.entries(compJson.usingComponents || {})) {
      using[tag] = this.resolveComponent(target, compPath);
    }
    const instKey = (owner.__isComponent ? 'c:' + owner.__id : 'p:' + owner.__id) + '|' + path + '|' + compPath;
    let inst = this.componentInstances.get(instKey);
    let created = false;
    if (!inst) {
      const props = {};
      if (cfg) {
        for (const [name, def] of Object.entries(cfg.properties || {})) {
          if (Object.prototype.hasOwnProperty.call(propRaw, name)) props[name] = convertProp(def, propRaw[name]);
        }
      }
      if (cfg) {
        inst = this.createComponentInstance(compPath, cfg, props, listeners, owner, hostAttrs, tagName, instKey);
      } else {
        inst = this.createFallbackComponent(compPath, listeners, owner, hostAttrs, tagName, instKey);
      }
      inst.__instKey = instKey;
      created = true;
    } else {
      inst.__listeners = listeners;
      inst.__hostAttrs = hostAttrs;
      inst.__tag = tagName;
      if (cfg) {
        const props = {};
        for (const [name, def] of Object.entries(cfg.properties || {})) {
          if (Object.prototype.hasOwnProperty.call(propRaw, name)) props[name] = convertProp(def, propRaw[name]);
          else props[name] = propertyDefault(def);
        }
        const changed = [];
        const olds = {};
        for (const [name, value] of Object.entries(props)) {
          if (Object.is(inst.data[name], value)) continue;
          olds[name] = inst.data[name];
          inst.data[name] = value;
          changed.push(name);
        }
        if (changed.length) this.triggerComponentObservers(inst, changed, olds);
      }
    }
    this.visitedComponents.add(instKey);
    inst.__externalClasses = external;
    if (owner) {
      owner.__components = owner.__components || [];
      if (!owner.__components.includes(inst)) owner.__components.push(inst);
    }
    if (owner.__isComponent) owner.__page = owner.__page || this.pageOf(owner);
    inst.__relationParent = ctx.relationParent || null;
    const page = this.pageOf(owner);
    if (page) {
      page.__componentKeys = page.__componentKeys || new Set();
      page.__componentKeys.add(instKey);
    }
    const hostNode = {
      tag: tagName,
      attr: hostAttrs,
      nid: this.nextNid++,
      comp: true,
    };
    const hostDataset = toDataset(hostAttrs);
    this.nodes.set(hostNode.nid, { owner, events: [], dataset: hostDataset, tag: tagName, component: inst });
    inst.__components = [];
    const slotFn = this.buildSlotRenderers(raw.children || [], owner, ctx, path);
    const childrenOut = [];
    if (cfg) {
      const gen = this.templates.wxml(compPath);
      if (gen) {
        let root;
        try { root = gen(inst.data, undefined, undefined); } catch (e) {
          this.logger.error && this.logger.error('组件模板 ' + compPath + ' 渲染异常:', e && e.stack || e);
        }
        if (root) {
          const childCtx = {
            using,
            slot: (name) => slotFn(name || 'default', inst),
            ownerKey: 'c:' + inst.__id,
            relationParent: inst,
            externalClasses: external,
          };
          const compCtxInst = inst;
          const rootChildren = root.children || [];
          for (let i = 0; i < rootChildren.length; i++) {
            const built = this.buildNode(rootChildren[i], compCtxInst, childCtx, '/' + i);
            this.appendBuilt(childrenOut, built);
          }
        }
      }
    } else {
      const fallback = slotFn('default', inst);
      for (const b of fallback) this.appendBuilt(childrenOut, b);
    }
    if (childrenOut.length) hostNode.children = childrenOut;
    if (created) this.triggerInitialObservers(inst);
    return hostNode;
  }

  createFallbackComponent(compPath, listeners, owner, hostAttrs, tagName, instKey) {
    const inst = {
      __id: ++this.componentId,
      __isComponent: true,
      __path: compPath,
      __tag: tagName,
      __hostAttrs: hostAttrs,
      __def: { data: {}, properties: {}, methods: {}, observers: {}, created: [], attached: [], ready: [], detached: [] },
      __listeners: listeners || {},
      __propDefs: {},
      __page: this.pageOf(owner),
      __relationParent: null,
      __components: [],
      __readyCalled: false,
      data: {},
    };
    inst.properties = inst.data;
    inst.setData = (obj, cb) => this.setInstanceData(inst, obj, cb);
    inst.triggerEvent = (name, detail, options) => this.triggerEvent(inst, name, detail, options);
    inst.selectComponent = (selector) => this.selectComponent(inst, selector, false)[0] || null;
    inst.selectAllComponents = (selector) => this.selectComponent(inst, selector, true);
    inst.createSelectorQuery = () => this.createSelectorQuery(inst);
    inst.groupSetData = (cb) => { if (typeof cb === 'function') cb(); };
    inst.createIntersectionObserver = () => this.createIntersectionObserver();
    inst.getRelationNodes = (relationPath) => this.relationNodes(inst, relationPath);
    inst.getOpenerEventChannel = () => ({ emit() {}, on() {} });
    inst.__instKey = instKey;
    this.componentInstances.set(instKey, inst);
    if (owner) {
      owner.__components = owner.__components || [];
      if (!owner.__components.includes(inst)) owner.__components.push(inst);
    }
    const page = this.pageOf(owner);
    if (page) {
      page.__componentKeys = page.__componentKeys || new Set();
      page.__componentKeys.add(instKey);
    }
    return inst;
  }

  renderCurrent() {
    const page = this.current;
    if (!page || page.__destroyed) return;
    if (this.rendering) return;
    this.rendering = true;
    try {
      let passes = 0;
      do {
        this.dirty = false;
        page.__dirty = false;
        this.nextNid = 1;
        this.nodes = new Map();
        this.stylePaths = new Set([page.route]);
        this.visitedComponents = new Set();
        this.readyQueue = [];
        const { using, json } = this.pageUsingComponents(page.route);
        const gen = this.templates.wxml(page.route);
        let root = null;
        if (gen) {
          try { root = gen(page.data, undefined, undefined); } catch (e) {
            this.logger.error && this.logger.error('页面模板 ' + page.route + ' 渲染异常:', e && e.stack || e);
            this.error = '页面模板渲染异常: ' + (e && e.message || e);
          }
        }
        page.__components = [];
        const ctx = { using, slot: null };
        const tree = [];
        const rootChildren = root ? (root.children || []) : [];
        for (let i = 0; i < rootChildren.length; i++) {
          const built = this.buildNode(rootChildren[i], page, ctx, '/' + i);
          this.appendBuilt(tree, built);
        }
        this.tree = tree;
        const pageTree = { tag: 'wx-page', children: tree };
        this.currentTree = pageTree;
        const newReady = this.readyQueue.slice();
        this.readyQueue = [];
        for (const inst of newReady) {
          if (inst.__readyCalled) continue;
          inst.__readyCalled = true;
          for (const fn of (inst.__def && inst.__def.ready) || []) {
            try { fn.call(inst); } catch (e) { this.logger.error && this.logger.error('ready 异常:', e && e.stack || e); }
          }
        }
        const cbs = page.__callbacks.splice(0);
        for (const cb of cbs) {
          try { cb(); } catch (e) { this.logger.error && this.logger.error('setData 回调异常:', e && e.stack || e); }
        }
        this.revision++;
        passes++;
        if (!this.dirty) break;
      } while (passes < 6);
      this.cleanupComponents(page);
    } finally {
      this.rendering = false;
    }
  }

  cleanupComponents(page) {
    if (!page || !page.__componentKeys) return;
    for (const key of Array.from(page.__componentKeys)) {
      if (this.visitedComponents.has(key)) continue;
      const inst = this.componentInstances.get(key);
      if (inst) this.detachComponent(inst);
      this.componentInstances.delete(key);
      page.__componentKeys.delete(key);
    }
  }

  invokeHandler(owner, handler, event) {
    if (!owner || !handler) return;
    const fn = owner[handler];
    if (typeof fn !== 'function') {
      this.logger.debug && this.logger.debug('[event] 缺少处理函数', handler, owner.route || owner.__path);
      return;
    }
    try {
      const value = fn(event);
      if (value && typeof value.catch === 'function') value.catch((e) => this.logger.error && this.logger.error('[event] ' + handler + ' 失败:', e && e.stack || e));
    } catch (e) {
      this.logger.error && this.logger.error('[event] ' + handler + ' 异常:', e && e.stack || e);
    }
  }

  dispatchEvent(input) {
    const o = input || {};
    const path = Array.isArray(o.path) ? o.path.map(Number) : [];
    const type = String(o.type || '');
    const detail = o.detail && typeof o.detail === 'object' ? o.detail : {};
    const extra = {};
    for (const k of ['touches', 'changedTouches', 'timestamp', 'keyCode']) {
      if (o[k] !== undefined) extra[k] = o[k];
    }
    const origin = path.length ? this.nodes.get(path[0]) : null;
    let stopped = false;
    for (const nid of path) {
      if (stopped) break;
      const rec = this.nodes.get(nid);
      if (!rec) continue;
      const bindings = rec.events.filter((e) => e.type === type);
      if (!bindings.length) continue;
      for (const b of bindings) {
        const event = Object.assign({
          type,
          timeStamp: Date.now(),
          detail,
          target: { id: origin && origin.dataset && origin.dataset.id || '', dataset: origin ? origin.dataset : {} },
          currentTarget: { id: rec.dataset && rec.dataset.id || '', dataset: rec.dataset || {} },
        }, extra);
        this.invokeHandler(rec.owner, b.handler, event);
        if (b.catch) { stopped = true; break; }
      }
    }
    this.scheduleRender(this.current);
    return this.snapshotView();
  }

  toastClear() {
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = null;
    this.ui.toast = null;
    this.revision++;
  }

  showToast(opts) {
    const o = opts || {};
    this.ui.toast = { title: o.title || '', icon: o.icon || 'none', duration: Number(o.duration) || 1500, at: Date.now() };
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.toastClear(), Number(o.duration) || 1500);
    if (this.toastTimer.unref) this.toastTimer.unref();
    this.revision++;
  }

  snapshotView() {
    this.interactive = true;
    if (this.current && this.current.__dirty) {
      try { this.renderCurrent(); } catch (e) { this.logger.error && this.logger.error('渲染失败:', e && e.stack || e); }
    }
    const page = this.current;
    const pageInfo = page ? {
      route: page.route,
      window: page.__config || {},
      nav: page.__nav || null,
      canGoBack: this.stack.length > 1,
    } : null;
    const tabIndex = page ? this.tabRoutes.indexOf(page.route) : -1;
    const tabBar = {
      visible: !!(page && tabIndex >= 0 && page.__tabBarVisible !== false),
      selected: tabIndex,
      height: TAB_BAR_HEIGHT,
      color: (this.appConfig.tabBar && this.appConfig.tabBar.color) || '#8a8a8a',
      selectedColor: (this.appConfig.tabBar && this.appConfig.tabBar.selectedColor) || '#2c2c2c',
      backgroundColor: (this.appConfig.tabBar && this.appConfig.tabBar.backgroundColor) || '#fff',
      list: ((this.appConfig.tabBar && this.appConfig.tabBar.list) || []).map((i) => ({
        pagePath: normalizeRoute(i.pagePath), text: i.text || '', iconData: i.iconData || '', selectedIconData: i.selectedIconData || '',
      })),
    };
    this.ensureMapPage();
    const mapViews = {};
    for (const [id, v] of this.mapViews) mapViews[id] = v;
    const location = this.runtime.state.location || {};
    return {
      path: page ? page.route : null,
      page: pageInfo,
      tree: page ? { tag: 'wx-page', children: this.tree || [] } : null,
      styles: Array.from(this.stylePaths || []),
      ui: {
        modal: this.ui.modal ? Object.assign({ id: this.ui.modal.id }, this.ui.modal.options) : null,
        toast: this.ui.toast,
        loading: this.ui.loading,
        tabBar,
        pullRefreshing: this.ui.pullRefreshing,
        mapViews,
      },
      location: Number.isFinite(Number(location.latitude)) && Number.isFinite(Number(location.longitude))
        ? { latitude: Number(location.latitude), longitude: Number(location.longitude) }
        : null,
      revision: this.revision,
      error: this.error,
      loginSkipped: !page && !this.runtime.storage.get('token') ? true : false,
    };
  }

  openModal(opts) {
    const o = opts || {};
    return new Promise((resolve, reject) => {
      const entry = {
        id: ++this.ui.modalId,
        options: {
          title: o.title || '',
          content: o.content || '',
          showCancel: o.showCancel !== false,
          cancelText: o.cancelText || '取消',
          confirmText: o.confirmText || '确定',
          cancelColor: o.cancelColor || '',
          confirmColor: o.confirmColor || '',
        },
        opts: o,
        resolve,
        reject,
      };
      this.ui.modalQueue.push(entry);
      this.pumpModal();
    });
  }

  pumpModal() {
    if (this.ui.modal || !this.ui.modalQueue.length) return;
    this.ui.modal = this.ui.modalQueue.shift();
    this.revision++;
    this.ui.lastModal = {
      title: this.ui.modal.options.title,
      content: this.ui.modal.options.content,
      confirmText: this.ui.modal.options.confirmText,
      cancelText: this.ui.modal.options.cancelText,
    };
    const st = this.runtime && this.runtime.state;
    if (st) st.lastModal = this.ui.lastModal;
  }

  respondModal(input) {
    const o = input || {};
    const active = this.ui.modal;
    if (!active) return { ok: false };
    if (o.id !== undefined && Number(o.id) !== active.id) return { ok: false };
    this.ui.modal = null;
    const result = { confirm: !!o.confirm, cancel: !o.confirm };
    if (o.content !== undefined) result.content = o.content;
    const opts = active.opts || {};
    setImmediate(() => {
      try { if (typeof opts.success === 'function') opts.success(result); } catch (e) { this.logger.error && this.logger.error('modal success 异常:', e && e.stack || e); }
      try { if (typeof opts.complete === 'function') opts.complete(result); } catch (e) { this.logger.error && this.logger.error('modal complete 异常:', e && e.stack || e); }
      active.resolve(result);
    });
    this.pumpModal();
    this.revision++;
    return { ok: true };
  }

  tapTab(index) {
    const i = Number(index);
    if (!Number.isInteger(i) || i < 0 || i >= this.tabRoutes.length) return false;
    this.switchTab(this.tabRoutes[i]);
    return true;
  }

  triggerPullDownRefresh() {
    if (!this.current) return;
    this.ui.pullRefreshing = true;
    this.revision++;
    this.callLifecycle(this.current, 'onPullDownRefresh');
  }

  showLoading(opts) {
    const o = opts || {};
    this.ui.loading = { title: o.title || '', mask: o.mask !== false };
    this.revision++;
  }

  hideLoading() {
    this.ui.loading = null;
    this.revision++;
  }

  showTabBar() {
    if (this.current) this.current.__tabBarVisible = true;
    this.revision++;
  }

  hideTabBar() {
    if (this.current) this.current.__tabBarVisible = false;
    this.revision++;
  }

  setNavigationBarTitle(opts) {
    if (!this.current) return;
    const title = opts && opts.title !== undefined ? String(opts.title) : '';
    this.current.__nav = Object.assign({}, this.current.__nav, { title });
    this.revision++;
  }

  setNavigationBarColor(opts) {
    if (!this.current) return;
    const o = opts || {};
    this.current.__nav = Object.assign({}, this.current.__nav, {
      frontColor: o.frontColor || (this.current.__nav && this.current.__nav.frontColor) || '#000000',
      backgroundColor: o.backgroundColor || (this.current.__nav && this.current.__nav.backgroundColor) || '#ffffff',
    });
    this.revision++;
  }

  ensureMapPage() {
    if (this.mapViewsPage !== this.current) {
      this.mapViews = new Map();
      this.mapViewsPage = this.current;
    }
  }

  findMapNode(id) {
    const key = String(id || 'map');
    let found = null;
    const walk = (node) => {
      if (!node || typeof node !== 'object' || found) return;
      const attrs = node.attr || {};
      if (node.tag === 'wx-map' && String(attrs.id || 'map') === key) {
        found = node;
        return;
      }
      for (const child of node.children || []) walk(child);
    };
    for (const node of this.tree || []) walk(node);
    return found;
  }

  mapCenter(id) {
    const key = String(id || 'map');
    const view = this.mapViews.get(key) || {};
    const reported = view.view || {};
    const node = this.findMapNode(key);
    const attrs = (node && node.attr) || {};
    const loc = this.runtime.state.location || {};
    const included = Array.isArray(view.includePoints) ? view.includePoints : [];
    let includeCenter = null;
    if (included.length) {
      const lats = included.map((p) => Number(p && p.latitude)).filter(Number.isFinite);
      const lngs = included.map((p) => Number(p && p.longitude)).filter(Number.isFinite);
      if (lats.length && lngs.length) {
        includeCenter = [
          (Math.min(...lats) + Math.max(...lats)) / 2,
          (Math.min(...lngs) + Math.max(...lngs)) / 2,
        ];
      }
    }
    const candidates = [
      [reported.latitude, reported.longitude],
      includeCenter,
      [view.latitude, view.longitude],
      [attrs.latitude, attrs.longitude],
    ];
    for (const candidate of candidates) {
      if (!candidate) continue;
      const [latitude, longitude] = candidate;
      const lat = Number(latitude);
      const lng = Number(longitude);
      if (Number.isFinite(lat) && Number.isFinite(lng)) return { latitude: lat, longitude: lng };
    }
    return { latitude: Number(loc.latitude), longitude: Number(loc.longitude) };
  }

  mapScale(id) {
    const key = String(id || 'map');
    const view = this.mapViews.get(key) || {};
    const reported = view.view || {};
    const node = this.findMapNode(key);
    const attrs = (node && node.attr) || {};
    for (const value of [reported.scale, view.scale, attrs.scale]) {
      const scale = Number(value);
      if (Number.isFinite(scale)) return scale;
    }
    return 16;
  }

  mapRegion(id) {
    const key = String(id || 'map');
    const view = this.mapViews.get(key) || {};
    const reported = view.view && view.view.region;
    if (reported && reported.southwest && reported.northeast) return reported;
    const center = this.mapCenter(key);
    const scale = Math.max(1, Math.min(20, this.mapScale(key)));
    const node = this.findMapNode(key);
    const style = String(node && node.attr && node.attr.style || '');
    const width = Number((/(?:^|;)\s*width:\s*([\d.]+)px/.exec(style) || [])[1]) || 390;
    const height = Number((/(?:^|;)\s*height:\s*([\d.]+)px/.exec(style) || [])[1]) || 844;
    const world = 256 * Math.pow(2, scale);
    const rad = center.latitude * Math.PI / 180;
    const x = (center.longitude + 180) / 360 * world;
    const y = (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2 * world;
    const lng = (px) => px / world * 360 - 180;
    const lat = (py) => Math.atan(Math.sinh(Math.PI * (1 - 2 * py / world))) * 180 / Math.PI;
    return {
      southwest: { latitude: lat(y + height / 2), longitude: lng(x - width / 2) },
      northeast: { latitude: lat(y - height / 2), longitude: lng(x + width / 2) },
    };
  }

  reportMap(input) {
    const o = input || {};
    if (!this.current || o.path && String(o.path) !== this.current.route) return { ok: true };
    const key = String(o.id || 'map');
    const latitude = Number(o.latitude);
    const longitude = Number(o.longitude);
    const scale = Number(o.scale);
    if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
      throw Object.assign(new Error('latitude/longitude 不合法'), { status: 400 });
    }
    if (!Number.isFinite(scale) || scale < 3 || scale > 20) {
      throw Object.assign(new Error('scale 不合法'), { status: 400 });
    }
    const next = { latitude, longitude, scale: Math.round(scale * 100) / 100 };
    if (o.region && o.region.southwest && o.region.northeast) {
      const sw = o.region.southwest;
      const ne = o.region.northeast;
      const values = [sw.latitude, sw.longitude, ne.latitude, ne.longitude].map(Number);
      if (values.every(Number.isFinite)) {
        next.region = {
          southwest: { latitude: values[0], longitude: values[1] },
          northeast: { latitude: values[2], longitude: values[3] },
        };
      }
    }
    this.ensureMapPage();
    const view = this.mapViews.get(key) || {};
    this.mapViews.set(key, Object.assign({}, view, { view: next }));
    this.revision++;
    return { ok: true };
  }

  createMapContext(id) {
    const app = this;
    const key = String(id || 'map');
    app.ensureMapPage();
    const complete = (opts, result) => {
      const o = opts || {};
      if (typeof o.success === 'function') setImmediate(() => o.success(result));
      if (typeof o.complete === 'function') setImmediate(() => o.complete(result));
    };
    return {
      moveToLocation(opts) {
        const o = opts || {};
        app.ensureMapPage();
        const loc = app.runtime.state.location || {};
        const latitude = o.latitude !== undefined ? Number(o.latitude) : Number(loc.latitude);
        const longitude = o.longitude !== undefined ? Number(o.longitude) : Number(loc.longitude);
        const view = app.mapViews.get(key) || {};
        const next = Object.assign({}, view, {
          seq: (Number(view.seq) || 0) + 1,
          latitude,
          longitude,
        });
        if (Number.isFinite(Number(o.scale))) next.scale = Number(o.scale);
        delete next.includePoints;
        delete next.padding;
        delete next.view;
        app.mapViews.set(key, next);
        app.revision++;
        complete(o, {});
      },
      includePoints(opts) {
        const o = opts || {};
        app.ensureMapPage();
        const view = app.mapViews.get(key) || {};
        const next = Object.assign({}, view, {
          seq: (Number(view.seq) || 0) + 1,
          includePoints: Array.isArray(o.points) ? o.points : [],
        });
        if (Array.isArray(o.padding)) next.padding = o.padding;
        delete next.view;
        app.mapViews.set(key, next);
        app.revision++;
        complete(o, {});
      },
      translateMarker(opts) {
        complete(opts, {});
      },
      getCenterLocation(opts) {
        app.ensureMapPage();
        complete(opts, app.mapCenter(key));
      },
      getRegion(opts) {
        app.ensureMapPage();
        complete(opts, app.mapRegion(key));
      },
      getScale(opts) {
        app.ensureMapPage();
        complete(opts, { scale: app.mapScale(key) });
      },
    };
  }
}

module.exports = { MiniApp, normalizeRoute, resolveRoute, setByPath, getByPath };
