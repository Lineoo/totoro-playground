const fs = require('fs');
const path = require('path');
const vm = require('vm');

const templateCache = new Map();
const moduleGlobals = {
  window: {},
  document: {},
  location: {},
  navigator: {},
  localStorage: {},
  history: {},
  Caches: {},
  screen: {},
  alert() {},
  confirm() {},
  prompt() {},
  XMLHttpRequest: function () {},
  WebSocket: function () {},
};

function loadTemplates(file) {
  const files = Array.isArray(file) ? file : [file];
  const key = files.join('\0');
  if (templateCache.has(key)) return templateCache.get(key);
  if (typeof global.window === 'undefined') global.window = global;
  global.__vd_version_info__ = { noCss: true };
  global.__webview_engine_version__ = 0.02;
  global.__rpxRecalculatingFuncs__ = global.__rpxRecalculatingFuncs__ || [];
  for (const f of files) vm.runInThisContext(fs.readFileSync(f, 'utf8'), { filename: f });
  const code = global.__wxAppCode__ || {};
  const bundle = {
    code,
    wxml(route) { return code[route + '.wxml']; },
    json(route) { return code[route + '.json']; },
  };
  templateCache.set(key, bundle);
  return bundle;
}

function extractModules(file) {
  const code = fs.readFileSync(file, 'utf8');
  const modules = new Map();
  let pos = 0;
  while (true) {
    const start = code.indexOf('define("', pos);
    if (start === -1) break;
    const nameEnd = code.indexOf('",function(', start);
    if (nameEnd === -1) throw new Error('bad module header at ' + start);
    const name = code.slice(start + 8, nameEnd);
    const fnStart = code.indexOf('function(', start);
    const end = code.indexOf('},{isPage:', fnStart);
    if (end === -1) throw new Error('bad module end for ' + name);
    modules.set(name, code.slice(fnStart, end + 1));
    pos = end + 1;
  }
  return modules;
}

class Loader {
  constructor(files) {
    this.modules = new Map();
    for (const file of (Array.isArray(files) ? files : [files])) {
      for (const [name, fn] of extractModules(file)) this.modules.set(name, fn);
    }
    this.cache = new Map();
    this.fns = new Map();
    this.failures = [];
  }

  resolve(id, parent) {
    let target = id;
    if (!target.startsWith('@babel/runtime/')) {
      if (target.startsWith('.')) {
        target = path.posix.join(path.posix.dirname(parent), target);
      }
      target = path.posix.normalize(target);
    }
    const candidates = [target, target + '.js'];
    for (const c of candidates) if (this.modules.has(c)) return c;
    if (parent && !target.startsWith('.') && !target.startsWith('@')) {
      const local = path.posix.join(path.posix.dirname(parent), target);
      for (const c of [local, local + '.js']) if (this.modules.has(c)) return c;
    }
    const base = path.posix.basename(target) + (target.endsWith('.js') ? '' : '.js');
    if (this.modules.has(base)) return base;
    return null;
  }

  fn(id) {
    if (!this.fns.has(id)) {
      this.fns.set(id, new Function('return (' + this.modules.get(id) + ')')());
    }
    return this.fns.get(id);
  }

  require(id, parent) {
    const resolved = this.resolve(id, parent || '');
    if (!resolved) throw new Error('module not found: ' + id + ' (from ' + parent + ')');
    if (this.cache.has(resolved)) return this.cache.get(resolved).exports;
    const mod = { exports: {}, id: resolved };
    this.cache.set(resolved, mod);
    const self = this;
    const req = function (name) { return self.require(name, resolved); };
    const globals = moduleGlobals;
    if (!global.__wxModuleStack) global.__wxModuleStack = [];
    global.__wxModuleStack.push(resolved);
    try {
      self.fn(resolved)(
        req, mod, mod.exports,
        globals.window, globals.document, {}, globals, {},
        globals, {}, {}, {}, {}, {}, {}, {},
        {}, {}, {}, {}, {}, global.wx, global.Reporter, {}, {}
      );
    } catch (e) {
      this.cache.delete(resolved);
      throw new Error('evaluate ' + resolved + ': ' + (e && e.stack || e));
    } finally {
      global.__wxModuleStack.pop();
    }
    return mod.exports;
  }
}

module.exports = { extractModules, Loader, loadTemplates };
