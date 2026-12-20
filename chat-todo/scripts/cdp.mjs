// Small zero-dependency CDP helper used for local UI verification.
// Usage: node scripts/cdp.mjs eval "<expression>" | shot <file.png> | click "<button text>"
import fs from 'node:fs';

const port = process.env.CDP_PORT || '9223';
const [command, ...args] = process.argv.slice(2);
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const page = targets.find((t) => t.type === 'page');
if (!page) throw new Error('No page target');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
let nextId = 1;
const pending = new Map();
ws.onmessage = (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(JSON.stringify(msg.error))); else resolve(msg.result);
  }
};
function send(method, params = {}) {
  const id = nextId++;
  return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
}
async function evaluate(expression) {
  const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (res.exceptionDetails) throw new Error(JSON.stringify(res.exceptionDetails).slice(0, 800));
  return res.result?.value;
}
if (command === 'eval') {
  console.log(JSON.stringify(await evaluate(args[0]), null, 2));
} else if (command === 'click') {
  const text = args[0];
  const res = await evaluate(`(() => { const els = [...document.querySelectorAll('button')].filter(e => e.offsetParent !== null && e.textContent.replace(/\\s+/g,' ').trim().includes(${JSON.stringify(text)})); if (!els.length) return 'NOT_FOUND'; els[els.length-1].click(); return 'CLICKED:' + els[els.length-1].textContent.trim().slice(0,80); })()`);
  console.log(res);
} else if (command === 'shot') {
  const res = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  fs.writeFileSync(args[0], Buffer.from(res.data, 'base64'));
  console.log(`saved ${args[0]}`);
} else {
  console.log('commands: eval | click | shot');
}
ws.close();
