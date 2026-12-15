/**
 * Capture the create-bot pending, slow, and error states.
 * The page is served on 127.0.0.1. Names in the form are fictional.
 *
 * HERMES_MOCK_WRITE_DELAY_MS holds profiles.create so the pending and slow
 * states can be photographed. HERMES_MOCK_WRITE_FAIL makes the next create fail.
 */
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import WebSocket from "ws";

const chromeBin = process.env.CHROME ?? "google-chrome";
const root = new URL("..", import.meta.url);
const outDir = new URL("../docs/screenshots/loading-feedback/", import.meta.url);

function start(command, args, env = {}) {
  const child = spawn(command, args, {
    cwd: root,
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  });
  child.stdout.on("data", (chunk) => process.stdout.write(chunk));
  child.stderr.on("data", (chunk) => process.stderr.write(chunk));
  return child;
}

function stop(child) {
  if (!child?.pid) return;
  try {
    process.kill(-child.pid, "SIGTERM");
  } catch {
    try {
      child.kill("SIGTERM");
    } catch {
      // Already gone.
    }
  }
}

async function waitForHttp(url) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // The server is still starting.
    }
    await delay(200);
  }
  throw new Error(`timed out waiting for ${url}`);
}

function connect(url) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const pending = new Map();
    let next = 0;
    socket.on("error", reject);
    socket.on("message", (raw) => {
      const message = JSON.parse(raw.toString());
      if (!message.id || !pending.has(message.id)) return;
      const { resolve: done, reject: fail } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) fail(new Error(JSON.stringify(message.error)));
      else done(message.result);
    });
    socket.on("open", () => {
      resolve({
        send(method, params = {}, sessionId) {
          const id = ++next;
          return new Promise((done, fail) => {
            pending.set(id, { resolve: done, reject: fail });
            const payload = { id, method, params };
            if (sessionId) payload.sessionId = sessionId;
            socket.send(JSON.stringify(payload));
          });
        },
        close() {
          socket.close();
        },
      });
    });
  });
}

async function evaluate(cdp, sessionId, expression) {
  const result = await cdp.send(
    "Runtime.evaluate",
    { expression, returnByValue: true, awaitPromise: true },
    sessionId,
  );
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
  return result.result?.value;
}

async function waitFor(cdp, sessionId, expression) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (await evaluate(cdp, sessionId, expression)) return;
    await delay(100);
  }
  const body = await evaluate(cdp, sessionId, "document.body ? document.body.innerText : ''");
  throw new Error(`timed out waiting for ${expression}\n${body}`);
}

async function shot(cdp, sessionId, file) {
  const box = await evaluate(
    cdp,
    sessionId,
    `(() => {
      const form = document.querySelector("[data-testid=new-bot-form]");
      if (!form) return null;
      const rect = form.getBoundingClientRect();
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    })()`,
  );
  if (!box) throw new Error("create-bot dialog is not open");
  const captured = await cdp.send(
    "Page.captureScreenshot",
    {
      format: "png",
      clip: {
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
        scale: 2,
      },
    },
    sessionId,
  );
  await writeFile(file, Buffer.from(captured.data, "base64"));
}

const FILL = `(() => {
  const set = (selector, value) => {
    const node = document.querySelector(selector);
    const proto = node instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(node, value);
    node.dispatchEvent(new Event("input", { bubbles: true }));
  };
  set("[data-testid=new-bot-name]", "orion");
  set("[data-testid=new-bot-description]", "Organiza notas e rascunhos curtos.");
  set("[data-testid=new-bot-soul]", "Responde de forma direta e guarda o contexto da conversa.");
  return true;
})()`;

async function login(cdp, sessionId) {
  await waitFor(cdp, sessionId, "!!document.querySelector('[data-testid=demo-login]')");
  await evaluate(cdp, sessionId, "document.querySelector('[data-testid=demo-login]').click()");
  await waitFor(cdp, sessionId, "!!document.querySelector('[data-testid=new-bot]')");
}

async function openCreate(cdp, sessionId) {
  await evaluate(cdp, sessionId, "document.querySelector('[data-testid=new-bot]').click()");
  await waitFor(cdp, sessionId, "!!document.querySelector('[data-testid=new-bot-form]')");
  await evaluate(cdp, sessionId, FILL);
  await evaluate(
    cdp,
    sessionId,
    "document.querySelector('[data-testid=create-bot-submit]').click()",
  );
}

let mock = start("node", ["mock/gateway.mjs"], {
  PORT: "8787",
  HERMES_MOCK_ALLOW_ORIGINS: "http://127.0.0.1:1420,http://localhost:1420",
  HERMES_MOCK_WRITE_DELAY_MS: "30000",
});
const vite = start("npx", ["vite", "--host", "127.0.0.1", "--port", "1420", "--strictPort"]);
const chrome = start(chromeBin, [
  "--headless=new",
  "--disable-gpu",
  "--no-sandbox",
  "--remote-debugging-port=9222",
  "--user-data-dir=/tmp/hermes-loading-chrome",
  "--window-size=1280,800",
]);

try {
  await mkdir(outDir, { recursive: true });
  await waitForHttp("http://127.0.0.1:8787/mock/health");
  await waitForHttp("http://127.0.0.1:1420");
  await waitForHttp("http://127.0.0.1:9222/json/version");
  const version = await fetch("http://127.0.0.1:9222/json/version").then((response) =>
    response.json(),
  );
  const cdp = await connect(version.webSocketDebuggerUrl);
  const { targetId } = await cdp.send("Target.createTarget", {
    url: "http://127.0.0.1:1420",
  });
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  await cdp.send("Page.enable", {}, sessionId);
  await cdp.send("Runtime.enable", {}, sessionId);
  await cdp.send(
    "Page.addScriptToEvaluateOnNewDocument",
    {
      source:
        "try{localStorage.setItem('hermes-bot.locale','pt-BR');localStorage.setItem('hermes-bot.theme','light')}catch(e){}",
    },
    sessionId,
  );
  await cdp.send(
    "Emulation.setDeviceMetricsOverride",
    { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false },
    sessionId,
  );
  await cdp.send("Page.reload", {}, sessionId);
  await login(cdp, sessionId);
  await openCreate(cdp, sessionId);
  const pendingNow = `(() => {
      const button = document.querySelector("[data-testid=create-bot-submit]");
      const name = document.querySelector("[data-testid=new-bot-name]");
      const text = button ? button.textContent : "";
      return !!button && button.disabled && text.includes("Criando")
        && !!name && name.matches(":disabled")
        && !document.querySelector("[data-testid=pending-status]");
    })()`;
  await waitFor(cdp, sessionId, pendingNow);
  await shot(cdp, sessionId, new URL("create-bot-pending-light.png", outDir));
  await evaluate(
    cdp,
    sessionId,
    "localStorage.setItem('hermes-bot.theme','dark'); document.documentElement.dataset.theme='dark'",
  );
  await delay(150);
  await waitFor(cdp, sessionId, "document.documentElement.dataset.theme==='dark'");
  await shot(cdp, sessionId, new URL("create-bot-pending-dark.png", outDir));
  await waitFor(
    cdp,
    sessionId,
    "!!document.querySelector('[data-testid=pending-status]') && document.querySelector('[data-testid=pending-status]').textContent.includes('Configurando o bot')",
  );
  await evaluate(
    cdp,
    sessionId,
    "localStorage.setItem('hermes-bot.theme','light'); document.documentElement.dataset.theme='light'",
  );
  await delay(150);
  await shot(cdp, sessionId, new URL("create-bot-slow.png", outDir));

  stop(mock);
  await delay(400);
  mock = start("node", ["mock/gateway.mjs"], {
    PORT: "8787",
    HERMES_MOCK_ALLOW_ORIGINS: "http://127.0.0.1:1420,http://localhost:1420",
    HERMES_MOCK_WRITE_FAIL: "Não foi possível criar este bot agora.",
  });
  await waitForHttp("http://127.0.0.1:8787/mock/health");
  await cdp.send("Page.reload", {}, sessionId);
  await login(cdp, sessionId);
  await openCreate(cdp, sessionId);
  await waitFor(
    cdp,
    sessionId,
    `(() => {
      const error = document.querySelector("[data-testid=form-error]");
      const button = document.querySelector("[data-testid=create-bot-submit]");
      const name = document.querySelector("[data-testid=new-bot-name]");
      return !!error && error.textContent.includes("Não foi possível criar este bot agora.")
        && !!button && !button.disabled && button.textContent.includes("Criar bot")
        && !!name && !name.matches(":disabled");
    })()`,
  );
  await shot(cdp, sessionId, new URL("create-bot-error.png", outDir));
  cdp.close();
  console.log("loading feedback screenshots written");
} finally {
  stop(mock);
  stop(vite);
  stop(chrome);
}
