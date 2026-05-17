import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const args = new Set(process.argv.slice(2));
const port = Number(process.env.PORT || 3000);

function npmInstallCommand() {
  if (process.env.npm_execpath && fs.existsSync(process.env.npm_execpath)) {
    return {
      command: process.execPath,
      args: [process.env.npm_execpath, 'install'],
    };
  }

  if (process.platform === 'win32') {
    return {
      command: 'cmd.exe',
      args: ['/d', '/s', '/c', 'npm install'],
    };
  }

  return {
    command: 'npm',
    args: ['install'],
  };
}

function run(command, commandArgs, options = {}) {
  return new Promise((resolve, reject) => {
    console.log(`> ${[command, ...commandArgs].join(' ')}`);
    const child = spawn(command, commandArgs, {
      cwd: rootDir,
      stdio: 'inherit',
      shell: false,
      ...options,
    });

    child.on('error', reject);
    child.on('exit', (code, signal) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(`${command} exited with ${code ?? signal}`));
    });
  });
}

function capture(command, commandArgs) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, commandArgs, {
      cwd: rootDir,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) {
        resolve(stdout.trim());
        return;
      }
      reject(new Error(stderr.trim() || `${command} exited with ${code}`));
    });
  });
}

async function updateFromOrigin() {
  await run('git', ['fetch', 'origin']);
  await run('git', ['reset', '--hard', 'origin/main']);
  await run('git', ['clean', '-fd', '-e', '.env', '-e', 'sessions', '-e', 'uploads']);
  const npmInstall = npmInstallCommand();
  await run(npmInstall.command, npmInstall.args);
}

async function listeningPidsOnPort() {
  if (process.platform === 'win32') {
    try {
      const output = await capture('powershell.exe', [
        '-NoProfile',
        '-Command',
        `$ErrorActionPreference = 'SilentlyContinue'; Get-NetTCPConnection -LocalPort ${port} -State Listen | Select-Object -ExpandProperty OwningProcess -Unique`,
      ]);
      return output.split(/\r?\n/).map((line) => Number(line.trim())).filter(Boolean);
    } catch {
      const output = await capture('netstat.exe', ['-ano', '-p', 'tcp']);
      const pids = new Set();
      const listenRe = new RegExp(`(?:0\\.0\\.0\\.0|127\\.0\\.0\\.1|\\[?::\\]?|\\[?::1\\]?):${port}\\s+.*LISTENING\\s+(\\d+)`, 'i');
      for (const line of output.split(/\r?\n/)) {
        const match = line.match(listenRe);
        if (match) pids.add(Number(match[1]));
      }
      return [...pids].filter(Boolean);
    }
  }

  for (const commandArgs of [
    ['lsof', ['-ti', `tcp:${port}`, '-sTCP:LISTEN']],
    ['fuser', [`${port}/tcp`]],
  ]) {
    try {
      const output = await capture(commandArgs[0], commandArgs[1]);
      const pids = output.split(/\s+/).map((value) => Number(value.trim())).filter(Boolean);
      if (pids.length) return [...new Set(pids)];
    } catch {
      // Try the next platform tool.
    }
  }
  return [];
}

async function processInfo(pid) {
  if (process.platform === 'win32') {
    const output = await capture('powershell.exe', [
      '-NoProfile',
      '-Command',
      `Get-CimInstance Win32_Process -Filter "ProcessId = ${pid}" | Select-Object ProcessId,Name,CommandLine | ConvertTo-Json -Compress`,
    ]);
    return JSON.parse(output || '{}');
  }

  const output = await capture('ps', ['-p', String(pid), '-o', 'pid=', '-o', 'comm=', '-o', 'args=']);
  const parts = output.trim().split(/\s+/);
  return {
    ProcessId: pid,
    Name: parts[1] || '',
    CommandLine: parts.slice(2).join(' '),
  };
}

function looksLikeThisServer(info) {
  const name = String(info?.Name || '').toLowerCase();
  const commandLine = String(info?.CommandLine || '').toLowerCase();
  const normalizedRoot = rootDir.toLowerCase().replace(/\\/g, '/');
  const normalizedCommand = commandLine.replace(/\\/g, '/');

  if (!name.includes('node') && !commandLine.includes('node')) return false;
  if (normalizedCommand.includes(`${normalizedRoot}/index.js`)) return true;
  return /\bindex\.js\b/.test(commandLine);
}

async function stopExistingServer() {
  const pids = await listeningPidsOnPort();
  if (!pids.length) {
    console.log(`No existing listener found on port ${port}.`);
    return;
  }

  for (const pid of pids) {
    const info = await processInfo(pid);
    if (!looksLikeThisServer(info)) {
      throw new Error(`Port ${port} is in use by PID ${pid}, but it does not look like this app: ${info.CommandLine || info.Name || 'unknown process'}`);
    }
    console.log(`Stopping existing server PID ${pid}.`);
    if (process.platform === 'win32') {
      await run('taskkill.exe', ['/PID', String(pid), '/T', '/F']);
    } else {
      try {
        process.kill(pid, 'SIGTERM');
      } catch (error) {
        if (error.code !== 'ESRCH') throw error;
      }
    }
  }

  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const remaining = await listeningPidsOnPort();
    if (!remaining.length) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Port ${port} is still in use after stopping the previous server.`);
}

async function startServer() {
  const logsDir = path.join(rootDir, 'temp', 'logs');
  fs.mkdirSync(logsDir, { recursive: true });
  const stdout = fs.openSync(path.join(logsDir, 'server.out.log'), 'a');
  const stderr = fs.openSync(path.join(logsDir, 'server.err.log'), 'a');
  const child = spawn(process.execPath, ['index.js'], {
    cwd: rootDir,
    detached: true,
    env: process.env,
    stdio: ['ignore', stdout, stderr],
    windowsHide: true,
  });
  child.unref();
  fs.closeSync(stdout);
  fs.closeSync(stderr);
  console.log(`Started server PID ${child.pid} on port ${port}.`);
}

function requestHealth() {
  return new Promise((resolve, reject) => {
    const req = http.get({
      hostname: '127.0.0.1',
      port,
      path: '/api/health',
      timeout: 1500,
    }, (res) => {
      res.resume();
      resolve(res.statusCode >= 200 && res.statusCode < 300);
    });
    req.on('timeout', () => {
      req.destroy(new Error('health check timed out'));
    });
    req.on('error', reject);
  });
}

async function waitForHealth() {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    try {
      if (await requestHealth()) {
        console.log(`Health check passed: http://localhost:${port}/api/health`);
        return;
      }
    } catch {
      // Server may still be starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`Server did not pass /api/health on port ${port} within 60 seconds.`);
}

async function restartServer() {
  await stopExistingServer();
  await startServer();
  if (!args.has('--skip-health')) await waitForHealth();
}

try {
  if (!args.has('--restart-only')) await updateFromOrigin();
  await restartServer();
} catch (error) {
  console.error(error?.stack || error?.message || error);
  process.exitCode = 1;
}
