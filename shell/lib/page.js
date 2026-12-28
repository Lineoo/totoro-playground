function clone(value) {
  try { return structuredClone(value); } catch (e) { return value; }
}

function pathTokens(key) {
  return String(key).split(/[.[\]]+/).filter(Boolean).map((p) => (/^\d+$/.test(p) ? Number(p) : p));
}

function setByPath(target, key, value) {
  const tokens = pathTokens(key);
  if (tokens.length === 0) return;
  let cur = target;
  for (let i = 0; i < tokens.length - 1; i++) {
    const tok = tokens[i];
    const next = tokens[i + 1];
    if (cur[tok] === null || typeof cur[tok] !== 'object') {
      cur[tok] = typeof next === 'number' ? [] : {};
    }
    cur = cur[tok];
  }
  cur[tokens[tokens.length - 1]] = value;
}

const componentStub = new Proxy({}, {
  get(target, prop) {
    if (prop in target) return target[prop];
    if (prop === 'show' || prop === 'hide' || prop === 'setData' || prop === 'selectComponent') {
      return () => {};
    }
    return () => {};
  },
  set(target, prop, value) { target[prop] = value; return true; },
});

function createPage(config) {
  const page = {};
  for (const key of Object.keys(config)) {
    if (key === 'data') continue;
    const value = config[key];
    page[key] = typeof value === 'function' ? value.bind(page) : value;
  }
  page.data = clone(config.data || {});
  page.route = 'pages/run/index';
  page.options = {};
  page.setData = function (obj, cb) {
    if (obj && typeof obj === 'object') {
      for (const key of Object.keys(obj)) setByPath(page.data, key, obj[key]);
    }
    if (typeof cb === 'function') setImmediate(cb);
  };
  page.selectComponent = function () { return componentStub; };
  page.selectAllComponents = function () { return []; };
  page.getOpenerEventChannel = function () { return { emit() {}, on() {} }; };
  page.createSelectorQuery = function () {
    const q = {
      select() { return q; },
      selectAll() { return q; },
      selectViewport() { return q; },
      boundingClientRect(cb) { if (cb) setImmediate(() => cb({ top: 0, bottom: 0, left: 0, right: 0, width: 393, height: 873 })); return q; },
      scrollOffset(cb) { if (cb) setImmediate(() => cb({ scrollTop: 0, scrollLeft: 0 })); return q; },
      exec(cb) { if (cb) setImmediate(() => cb([])); return q; },
    };
    return q;
  };
  page.getTabBar = function () { return null; };
  page.triggerEvent = function () {};
  return page;
}

module.exports = { createPage, setByPath };
