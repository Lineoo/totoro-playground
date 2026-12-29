'use strict';

// 只读扫描微信 WMPF 进程内存，找 WXXCX 开头的 token 候选（Linux）。
// 方法与 totoro-heaven 的 Linux 扫描器一致：/proc/<pid>/maps + /proc/<pid>/mem。
const { open, readdir, readFile } = require('node:fs/promises');

const TOKEN_MIN_LEN = 80;
const TOKEN_MAX_CANDIDATES = 12;
const TOKEN_SHAPE = /^WXXCX[A-Za-z0-9+/=]+$/;
const SCAN_MAX_REGION = 1024 * 1024 * 1024;
const SCAN_CHUNK = 1024 * 1024;
const SCAN_OVERLAP = 256;
const ROLE_RANK = { host: 0, network: 1, utility: 2, skip: 9 };

function isTokenShape(value) {
  const t = typeof value === 'string' ? value.trim() : '';
  return t.length >= TOKEN_MIN_LEN && TOKEN_SHAPE.test(t);
}

function findCandidates(buf, max = TOKEN_MAX_CANDIDATES) {
  if (!buf || buf.length < TOKEN_MIN_LEN) return [];
  const text = buf.toString('latin1');
  const out = [];
  const seen = new Set();
  for (const m of text.matchAll(/WXXCX[A-Za-z0-9+/=]{75,}/g)) {
    const token = m[0];
    if (!isTokenShape(token) || seen.has(token)) continue;
    seen.add(token);
    out.push(token);
    if (out.length >= max) return out;
  }
  for (const m of text.matchAll(/W\x00X\x00X\x00C\x00X\x00(?:[A-Za-z0-9+/=]\x00){75,}/g)) {
    const token = Buffer.from(m[0], 'latin1').toString('utf16le');
    if (!isTokenShape(token) || seen.has(token)) continue;
    seen.add(token);
    out.push(token);
    if (out.length >= max) return out;
  }
  return out;
}

function mergeCandidates(existing, next) {
  const out = [];
  const seen = new Set();
  for (const token of [...existing, ...next]) {
    if (!isTokenShape(token) || seen.has(token)) continue;
    seen.add(token);
    out.push(token);
    if (out.length >= TOKEN_MAX_CANDIDATES) break;
  }
  return out;
}

function classifyProcess(comm, cmdline) {
  const c = String(comm ?? '').trim().toLowerCase();
  if (!/^wechatappex(?:\.bin)?$/.test(c)) return 'skip';
  const cmd = String(cmdline ?? '');
  if (/--type=(?:renderer|gpu-process|zygote|broker)\b/.test(cmd)) return 'skip';
  if (/--type=utility\b/.test(cmd)) {
    return /--utility-sub-type=network\.mojom\.NetworkService\b/.test(cmd) ? 'network' : 'utility';
  }
  if (!/--type=/.test(cmd)) return 'host';
  return 'skip';
}

async function readText(path) {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return '';
  }
}

async function listProcesses() {
  const names = await readdir('/proc');
  const out = [];
  for (const name of names) {
    if (!/^\d+$/.test(name)) continue;
    const pid = Number(name);
    const comm = (await readText(`/proc/${pid}/comm`)).trim();
    if (!comm.toLowerCase().includes('wechatappex')) continue;
    const cmdline = (await readText(`/proc/${pid}/cmdline`)).replace(/\0/g, ' ').trim();
    const role = classifyProcess(comm, cmdline);
    if (role === 'skip') continue;
    out.push({ pid, comm, cmdline, role });
  }
  return out.sort((a, b) => ROLE_RANK[a.role] - ROLE_RANK[b.role] || a.pid - b.pid);
}

function parseMapLine(line) {
  const parts = String(line ?? '').trim().split(/\s+/);
  if (parts.length < 2) return null;
  const [a, b] = parts[0].split('-');
  const start = Number.parseInt(a, 16);
  const end = Number.parseInt(b, 16);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end <= start) return null;
  return { start, end, perms: parts[1], path: parts.length >= 6 ? parts.slice(5).join(' ') : '' };
}

function shouldScan(range) {
  return range.perms.includes('r') &&
    range.end > range.start &&
    range.end - range.start <= SCAN_MAX_REGION &&
    range.path !== '[vvar]' && range.path !== '[vsyscall]';
}

function permissionError(pid, err) {
  return Object.assign(
    new Error(`读取 /proc/${pid}/mem 被拒绝（${err.code}）。默认 ptrace_scope=1 会禁止读非子进程内存。`),
    { permission: true },
  );
}

async function scanPid(pid) {
  const maps = await readFile(`/proc/${pid}/maps`, 'utf8');
  const ranges = maps.split('\n').map(parseMapLine).filter(Boolean).filter(shouldScan);
  let handle;
  try {
    handle = await open(`/proc/${pid}/mem`, 'r');
  } catch (err) {
    if (err && (err.code === 'EACCES' || err.code === 'EPERM')) throw permissionError(pid, err);
    throw err;
  }
  const buf = Buffer.alloc(SCAN_CHUNK);
  let candidates = [];
  let bytesRead = 0;
  try {
    for (const range of ranges) {
      let pos = range.start;
      while (pos < range.end) {
        const want = Math.min(SCAN_CHUNK, range.end - pos);
        let n = 0;
        try {
          n = (await handle.read(buf, 0, want, pos)).bytesRead;
        } catch (err) {
          if (err && (err.code === 'EACCES' || err.code === 'EPERM')) throw permissionError(pid, err);
          break;
        }
        if (!n) break;
        bytesRead += n;
        candidates = mergeCandidates(candidates, findCandidates(buf.subarray(0, n)));
        if (candidates.length >= TOKEN_MAX_CANDIDATES) return { candidates, bytesRead };
        const step = n - SCAN_OVERLAP;
        if (step <= 0) break;
        pos += step;
      }
    }
  } finally {
    await handle.close().catch(() => {});
  }
  return { candidates, bytesRead };
}

async function scanTokens() {
  const empty = { tokens: [], error: '', detail: '', processes: 0, bytesRead: 0 };
  if (process.platform !== 'linux') {
    return { ...empty, error: 'UNSUPPORTED', detail: '当前平台没有内存扫描实现（仅支持 Linux）' };
  }
  let processes;
  try {
    processes = await listProcesses();
  } catch (err) {
    return { ...empty, error: 'SCAN_FAILED', detail: `无法读取 /proc：${err && err.message || err}` };
  }
  if (!processes.length) return { ...empty, error: 'NO_PROCESS' };

  let tokens = [];
  let bytesRead = 0;
  let permission = '';
  let lastError = '';
  for (const proc of processes) {
    if (tokens.length >= TOKEN_MAX_CANDIDATES) break;
    try {
      const result = await scanPid(proc.pid);
      bytesRead += result.bytesRead;
      tokens = mergeCandidates(tokens, result.candidates);
    } catch (err) {
      if (err && err.permission) permission = err.message;
      else lastError = err && err.message || String(err);
    }
  }
  const base = { processes: processes.length, bytesRead };
  if (tokens.length) return { ...base, tokens, error: '', detail: '' };
  if (permission) return { ...base, tokens: [], error: 'NO_PERMISSION', detail: permission };
  if (lastError) return { ...base, tokens: [], error: 'SCAN_FAILED', detail: lastError };
  return { ...base, tokens: [], error: 'NO_TOKEN', detail: '' };
}

module.exports = { scanTokens, findCandidates, isTokenShape };
