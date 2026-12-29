'use strict';

// 只读扫描微信 WMPF 进程内存，找 WXXCX 开头的 token 候选。
// Linux：/proc/<pid>/maps + /proc/<pid>/mem；Windows：PowerShell + Add-Type P/Invoke。
const { open, readdir, readFile } = require('node:fs/promises');
const { spawn } = require('node:child_process');
const { mkdirSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');

const TOKEN_MIN_LEN = 80;
const TOKEN_MAX_CANDIDATES = 12;
const TOKEN_SHAPE = /^WXXCX[A-Za-z0-9+/=]+$/;
const SCAN_MAX_REGION = 1024 * 1024 * 1024;
const SCAN_CHUNK = 1024 * 1024;
const SCAN_OVERLAP = 256;
const ROLE_RANK = { host: 0, network: 1, utility: 2, skip: 9 };

// PowerShell 源码必须保持纯 ASCII（PS 5.1 按系统 ANSI 解码无 BOM 文件）。
const TOKEN_SCAN_PS1 = `param(
  [int]$Max = 12,
  [string]$TitleNeedle = ''
)
$ErrorActionPreference = 'Stop'

if ([string]::IsNullOrEmpty($TitleNeedle)) { $TitleNeedle = -join ([char]0x9F99, [char]0x732B) }

try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}

$script:TotoroPhase = 'start'
trap {
  $detail = ''
  try {
    $detail = [string]$_.Exception.Message
    if ($_.InvocationInfo -and $_.InvocationInfo.ScriptLineNumber) {
      $detail = ('line ' + $_.InvocationInfo.ScriptLineNumber + ': ' + $detail)
    }
  } catch {}
  $fail = @{
    nonce = ''
    tokens = @()
    error = 'SCRIPT_FAILED'
    processes = -1
    phase = [string]$script:TotoroPhase
    detail = $detail
    psVersion = $PSVersionTable.PSVersion.ToString()
    bytesRead = 0
  } | ConvertTo-Json -Depth 3 -Compress
  [Console]::Out.WriteLine($fail)
  exit 1
}

$cs = @'
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;

public static class TotoroMemScan {
  [StructLayout(LayoutKind.Sequential)]
  public struct MEMORY_BASIC_INFORMATION {
    public IntPtr BaseAddress;
    public IntPtr AllocationBase;
    public uint AllocationProtect;
    public UIntPtr RegionSize;
    public uint State;
    public uint Protect;
    public uint Type;
  }
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool ReadProcessMemory(IntPtr h, IntPtr addr, byte[] buf, IntPtr size, out IntPtr read);
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr VirtualQueryEx(IntPtr h, IntPtr addr, IntPtr mbi, IntPtr len);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);

  const uint PROCESS_VM_READ = 0x0010;
  const uint PROCESS_QUERY_INFORMATION = 0x0400;
  const uint MEM_COMMIT = 0x1000;
  const uint MEM_PRIVATE = 0x20000;
  const uint MEM_MAPPED = 0x40000;
  const uint MEM_IMAGE = 0x1000000;
  const uint PAGE_GUARD = 0x100;
  const int CHUNK = 1048576;
  const int OVERLAP = 4096;
  const int MIN_LEN = 80;
  const long MAX_REGION = 536870912L;

  public static long TotalBytes = 0;

  static void ScanBuffer(byte[] buf, int len, List<string> found, int max) {
    for (int i = 0; i + 5 <= len; i++) {
      if (!(buf[i] == 87 && buf[i + 1] == 88 && buf[i + 2] == 88 && buf[i + 3] == 67 && buf[i + 4] == 88)) continue;
      int end = i + 5;
      while (end < len) {
        byte b = buf[end];
        bool okc = (b >= 48 && b <= 57) || (b >= 65 && b <= 90) || (b >= 97 && b <= 122) || b == 43 || b == 47 || b == 61;
        if (!okc) break;
        end++;
      }
      int l = end - i;
      if (l >= MIN_LEN) {
        string s = Encoding.ASCII.GetString(buf, i, l);
        if (!found.Contains(s)) { found.Add(s); if (found.Count >= max) return; }
      }
      i = end - 1;
    }
  }

  public static string[] Scan(int pid, int max) {
    List<string> found = new List<string>();
    IntPtr h = OpenProcess(PROCESS_VM_READ | PROCESS_QUERY_INFORMATION, false, pid);
    if (h == IntPtr.Zero) return found.ToArray();
    try {
      int mbiSize = Marshal.SizeOf(typeof(MEMORY_BASIC_INFORMATION));
      IntPtr mbiPtr = Marshal.AllocHGlobal(mbiSize);
      try {
        long addr = 0;
        byte[] buf = new byte[CHUNK];
        while (addr >= 0 && addr < 0x7FFFFFFFFFFF) {
          if (VirtualQueryEx(h, new IntPtr(addr), mbiPtr, new IntPtr(mbiSize)) == IntPtr.Zero) break;
          MEMORY_BASIC_INFORMATION mbi = (MEMORY_BASIC_INFORMATION)Marshal.PtrToStructure(mbiPtr, typeof(MEMORY_BASIC_INFORMATION));
          long region = (long)mbi.RegionSize.ToUInt64();
          if (region <= 0) break;
          bool wanted = mbi.State == MEM_COMMIT && region <= MAX_REGION &&
            (mbi.Type == MEM_PRIVATE || mbi.Type == MEM_MAPPED || mbi.Type == MEM_IMAGE) &&
            (mbi.Protect & PAGE_GUARD) == 0;
          if (wanted) {
            long off = 0;
            long baseAddr = mbi.BaseAddress.ToInt64();
            while (off < region) {
              int readSize = (int)Math.Min((long)CHUNK, region - off);
              IntPtr got;
              if (ReadProcessMemory(h, new IntPtr(baseAddr + off), buf, new IntPtr(readSize), out got)) {
                int n = (int)got;
                if (n > 0) {
                  TotalBytes += n;
                  ScanBuffer(buf, n, found, max);
                  if (found.Count >= max) return found.ToArray();
                }
              }
              if (off + readSize >= region) break;
              off += readSize - OVERLAP;
            }
          }
          addr += region;
        }
      } finally { Marshal.FreeHGlobal(mbiPtr); }
    } finally { CloseHandle(h); }
    return found.ToArray();
  }
}
'@

$script:TotoroPhase = 'compile'
Add-Type -TypeDefinition $cs -Language CSharp | Out-Null

$script:TotoroPhase = 'enumerate'
$procs = @(Get-Process -Name 'WeChatAppEx' -ErrorAction SilentlyContinue | Where-Object { $_ -ne $null })
$tokens = New-Object System.Collections.Generic.List[string]
$scanError = ''

if ($procs.Count -eq 0) {
  $scanError = 'NO_PROCESS'
} else {
  $script:TotoroPhase = 'scan'
  $withTitle = @($procs | Where-Object { $_.MainWindowTitle -like ('*' + $TitleNeedle + '*') })
  $without = @($procs | Where-Object { -not ($_.MainWindowTitle -like ('*' + $TitleNeedle + '*')) })
  $ordered = @($withTitle) + @($without)
  foreach ($p in $ordered) {
    try {
      $r = [TotoroMemScan]::Scan($p.Id, $Max)
      if ($r -and $r.Count -gt 0) {
        foreach ($t in $r) { if (-not $tokens.Contains($t)) { $tokens.Add($t) } }
        if ($tokens.Count -ge $Max) { break }
      }
    } catch {
      [Console]::Error.WriteLine('scan pid ' + $p.Id + ' failed: ' + $_.Exception.Message)
    }
  }
  if ($tokens.Count -eq 0) { $scanError = 'NO_TOKEN' }
}

$payload = @{
  nonce = ''
  tokens = @($tokens)
  error = $scanError
  processes = $procs.Count
  phase = [string]$script:TotoroPhase
  psVersion = $PSVersionTable.PSVersion.ToString()
  bytesRead = [TotoroMemScan]::TotalBytes
} | ConvertTo-Json -Depth 3 -Compress

$script:TotoroPhase = 'post'
[Console]::Out.WriteLine($payload)
exit 0
`;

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

function runPowerShell(args) {
  return new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const out = [];
    let collected = 0;
    const onData = (buf) => {
      if (collected >= 4000 * 2) return;
      out.push(buf);
      collected += buf.length;
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('error', reject);
    child.on('exit', (code) => resolve({ code, output: Buffer.concat(out).toString('utf8') }));
  });
}

function parseScannerPayload(output) {
  const lines = output.split(/\r?\n/).filter((l) => l.trim().startsWith('{'));
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      return JSON.parse(lines[i]);
    } catch {
      /* 试上一行 */
    }
  }
  return null;
}

function windowsResult(payload, output, code) {
  const tokens = mergeCandidates([], Array.isArray(payload && payload.tokens) ? payload.tokens : []);
  if (tokens.length && !payload.error) {
    return { tokens, error: '', detail: '', processes: Number(payload.processes) || 0, bytesRead: Number(payload.bytesRead) || 0 };
  }
  const error = payload && payload.error ? String(payload.error) : 'SCAN_FAILED';
  const detail = payload
    ? [payload.detail, payload.phase ? `phase=${payload.phase}` : '', payload.psVersion ? `PowerShell ${payload.psVersion}` : '']
      .filter(Boolean).join('; ')
    : `PowerShell 输出无法解析（退出码 ${code}）：${output.trim().slice(0, 500)}`;
  return {
    tokens: [],
    error,
    detail,
    processes: Number(payload && payload.processes) || 0,
    bytesRead: Number(payload && payload.bytesRead) || 0,
  };
}

async function scanWindows() {
  const dir = path.join(tmpdir(), 'totoro-playground-token');
  mkdirSync(dir, { recursive: true });
  const script = path.join(dir, 'scan-memory.ps1');
  writeFileSync(script, TOKEN_SCAN_PS1, 'utf8');
  const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-Max', String(TOKEN_MAX_CANDIDATES)];
  let result;
  try {
    result = await runPowerShell(args);
  } catch (err) {
    return {
      tokens: [],
      error: 'SCAN_FAILED',
      detail: `无法启动 PowerShell：${err && err.message || err}`,
      processes: 0,
      bytesRead: 0,
    };
  }
  const payload = parseScannerPayload(result.output);
  return windowsResult(payload, result.output, result.code);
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
  if (process.platform === 'win32') return scanWindows();
  if (process.platform !== 'linux') {
    return { ...empty, error: 'UNSUPPORTED', detail: '当前平台没有内存扫描实现（仅支持 Windows 与 Linux）' };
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
