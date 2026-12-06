import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStaticServer } from '../../tools/serve.mjs';

export async function openChromium(binary, { url, entryPath = '/', profileDir = tmpdir(), touchPoints = 1 } = {}) {
  const server = !url && createStaticServer();
  if (server) {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    url = new URL(entryPath, `http://127.0.0.1:${server.address().port}`).href;
  }
  const profile = await mkdtemp(join(profileDir, 'sgstory-chromium-'));
  const chrome = spawn(binary, ['--headless', '--remote-debugging-pipe', '--disable-gpu', '--no-first-run',
    '--no-sandbox', '--disable-background-networking', `--user-data-dir=${profile}`],
  { stdio: ['ignore', 'ignore', 'inherit', 'pipe', 'pipe'] });
  const pending = new Map();
  const sessions = new Map();
  let buffer = '', id = 0, fatal;
  function rejectPending(error) {
    for (const runner of pending.values()) {
      clearTimeout(runner.timer);
      runner.reject(error);
    }
    pending.clear();
  }
  chrome.stdio[4].setEncoding('utf8');
  chrome.stdio[4].on('data', chunk => {
    buffer += chunk;
    let end;
    while ((end = buffer.indexOf('\0')) !== -1) {
      const reply = JSON.parse(buffer.slice(0, end));
      buffer = buffer.slice(end + 1);
      if (reply.id) {
        const runner = pending.get(reply.id);
        if (!runner) continue;
        const { resolve, reject, timer } = runner;
        clearTimeout(timer);
        pending.delete(reply.id);
        if (reply.error) reject(new Error(JSON.stringify(reply.error)));
        else resolve(reply.result);
      }
      const page = sessions.get(reply.sessionId);
      if (!page || fatal) continue;
      const { errors, requests, listeners } = page;
      try {
        for (const listener of listeners.get(reply.method) ?? []) listener(reply.params);
      } catch (error) {
        // A failed event assertion must reject the harness immediately, not
        // wait for the test to inspect the response (which may never arrive).
        fatal = error;
        rejectPending(error);
      }
      if (reply.method === 'Network.requestWillBeSent') requests.set(reply.params.requestId, reply.params.request.url);
      if (reply.method === 'Network.loadingFailed' && !reply.params.canceled) {
        errors.push({ loadingFailed: true, url: requests.get(reply.params.requestId), errorText: reply.params.errorText });
      }
      if (['Network.loadingFinished', 'Network.loadingFailed'].includes(reply.method)) requests.delete(reply.params.requestId);
      if (reply.method === 'Runtime.exceptionThrown' ||
          (reply.method === 'Runtime.consoleAPICalled' && reply.params.type === 'error') ||
          (reply.method === 'Log.entryAdded' && reply.params.entry.level === 'error') ||
          (reply.method === 'Network.responseReceived' && reply.params.response.status >= 400)) errors.push(reply.params);
    }
  });
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    if (fatal) return reject(fatal);
    const callId = ++id;
    const timer = setTimeout(() => {
      pending.delete(callId);
      reject(new Error(`CDP timeout: ${method}`));
    }, 15_000);
    pending.set(callId, { resolve, reject, timer });
    chrome.stdio[3].write(`${JSON.stringify({ id: callId, method, params, sessionId })}\0`);
  });
  let terminated = false;
  const done = new Promise(resolve => {
    const stop = error => {
      terminated = true;
      rejectPending(error);
      resolve();
    };
    chrome.once('exit', code => stop(new Error(`Chromium exited with ${code}`)));
    chrome.once('error', stop);
  });
  const close = async () => {
    if (!terminated) chrome.kill();
    await done;
    if (server) await new Promise(resolve => server.close(resolve));
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  };
  async function newPage() {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const errors = [], requests = new Map(), listeners = new Map();
    sessions.set(sessionId, { errors, requests, listeners });
    const on = (method, listener) => {
      const set = listeners.get(method) ?? new Set();
      listeners.set(method, set);
      set.add(listener);
      return () => set.delete(listener);
    };
    const command = (method, params) => send(method, params, sessionId);
    for (const domain of ['Page', 'Runtime', 'Log', 'Network']) await command(`${domain}.enable`);
    await command('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await command('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: touchPoints });
    const evaluate = async (fn, ...args) => {
      const reply = await command('Runtime.evaluate', {
        expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true,
      });
      if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text);
      return reply.result.value;
    };
    const until = async (fn, ...args) => {
      for (let i = 0; i < 120; i++) {
        if (await evaluate(fn, ...args)) return;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      throw new Error(`Wait expired: ${fn}\n${JSON.stringify(errors)}`);
    };
    const tap = async selector => {
      const point = await evaluate(sel => {
        const element = document.querySelector(sel);
        if (!element) throw new Error(`Tap target missing: ${sel}`);
        const { x, y, width, height } = element.getBoundingClientRect();
        return { x: x + width / 2, y: y + height / 2 };
      }, selector);
      await command('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
      await command('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    const key = async (key, windowsVirtualKeyCode = key === 'Tab' ? 9 : 27) => {
      const enter = key === 'Enter';
      await command('Input.dispatchKeyEvent', { type: enter ? 'keyDown' : 'rawKeyDown', key, code: key, windowsVirtualKeyCode,
        ...(enter && { text: '\r', unmodifiedText: '\r' }) });
      await command('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode });
    };
    const shot = async path => {
      const { data } = await command('Page.captureScreenshot', { format: 'png' });
      await writeFile(path, Buffer.from(data, 'base64'));
    };
    const settled = () => until(() => !document.querySelector('#game[data-save-pending]'));
    const closePage = async () => {
      if (!sessions.has(sessionId)) return;
      await send('Target.closeTarget', { targetId });
      sessions.delete(sessionId);
    };
    return { url, command, evaluate, until, tap, key, shot, settled, errors, on, closePage };
  }
  try { return { ...await newPage(), newPage, close }; }
  catch (error) { await close(); throw error; }
}
