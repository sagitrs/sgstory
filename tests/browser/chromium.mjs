import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { writeFile } from 'node:fs/promises';
import { createStaticServer } from '../../tools/serve.mjs';

export async function openChromium(binary) {
  const server = createStaticServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}`;
  const chrome = spawn(binary, ['--headless', '--remote-debugging-pipe', '--disable-gpu', '--no-first-run',
    '--no-sandbox', '--disable-background-networking'], { stdio: ['ignore', 'ignore', 'inherit', 'pipe', 'pipe'] });
  const pending = new Map();
  const errors = [];
  let buffer = '', id = 0, sessionId;
  chrome.stdio[4].setEncoding('utf8');
  chrome.stdio[4].on('data', chunk => {
    buffer += chunk;
    let end;
    while ((end = buffer.indexOf('\0')) !== -1) {
      const reply = JSON.parse(buffer.slice(0, end));
      buffer = buffer.slice(end + 1);
      if (reply.id) {
        const { resolve, reject } = pending.get(reply.id);
        pending.delete(reply.id);
        if (reply.error) reject(new Error(JSON.stringify(reply.error)));
        else resolve(reply.result);
      }
      if (reply.method === 'Runtime.exceptionThrown' ||
          (reply.method === 'Runtime.consoleAPICalled' && reply.params.type === 'error') ||
          (reply.method === 'Log.entryAdded' && reply.params.entry.level === 'error') ||
          (reply.method === 'Network.responseReceived' && reply.params.response.status >= 400)) errors.push(reply.params);
    }
  });
  const command = (method, params = {}) => new Promise((resolve, reject) => {
    pending.set(++id, { resolve, reject });
    chrome.stdio[3].write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
  });
  let terminated = false;
  const done = new Promise(resolve => {
    const stop = error => {
      terminated = true;
      for (const runner of pending.values()) runner.reject(error);
      resolve();
    };
    chrome.once('exit', code => stop(new Error(`Chromium exited with ${code}`)));
    chrome.once('error', stop);
  });
  const close = async () => {
    if (!terminated) chrome.kill();
    await done;
    await new Promise(resolve => server.close(resolve));
  };
  try {
    const { targetId } = await command('Target.createTarget', { url: 'about:blank' });
    ({ sessionId } = await command('Target.attachToTarget', { targetId, flatten: true }));
    for (const domain of ['Page', 'Runtime', 'Log', 'Network']) await command(`${domain}.enable`);
    await command('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await command('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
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
      for (const type of ['rawKeyDown', 'keyUp']) await command('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode });
    };
    const shot = async path => {
      const { data } = await command('Page.captureScreenshot', { format: 'png' });
      await writeFile(path, Buffer.from(data, 'base64'));
    };
    return { url, command, evaluate, until, tap, key, shot, close, errors };
  } catch (error) { await close(); throw error; }
}
