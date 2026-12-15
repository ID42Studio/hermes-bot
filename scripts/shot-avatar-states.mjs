/**
 * Capture the dev avatar gallery on 127.0.0.1.
 * Neutral fictional bots only. Does not talk to a remote host.
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import WebSocket from "ws";

const chromeBin = process.env.CHROME ?? "/usr/bin/google-chrome-stable";
const root = new URL("..", import.meta.url);
const outDir = new URL("../docs/screenshots/avatar-states/", import.meta.url);

function start(command, args) {
  const child = spawn(command, args, {
    cwd: root,
    env: process.env,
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
    child.kill("SIGTERM");
  }
}

async function waitForHttp(url) {
  const deadline = Date.now() + 30000;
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
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      const result = await cdp.send(
        "Runtime.evaluate",
        { expression, returnByValue: true, awaitPromise: true },
        sessionId,
      );
      if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
      return result.result?.value;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!message.includes("context was destroyed") || attempt === 7) throw error;
      await delay(250);
    }
  }
  return undefined;
}

async function shot(cdp, sessionId, selector, file, theme) {
  const box = await evaluate(
    cdp,
    sessionId,
    `(() => {
      document.documentElement.dataset.theme = ${JSON.stringify(theme)};
      const node = document.querySelector(${JSON.stringify(selector)});
      if (!node) throw new Error("missing shot");
      node.scrollIntoView({ block: "start" });
      const box = node.getBoundingClientRect();
      return {
        x: Math.max(0, box.x),
        y: Math.max(0, box.y),
        width: Math.ceil(box.width),
        height: Math.ceil(box.height),
      };
    })()`,
  );
  const png = await cdp.send(
    "Page.captureScreenshot",
    {
      format: "png",
      clip: { ...box, scale: 1 },
      captureBeyondViewport: true,
    },
    sessionId,
  );
  const bytes = Buffer.from(png.data, "base64");
  await mkdir(outDir, { recursive: true });
  const dest = new URL(file, outDir);
  await import("node:fs/promises").then((fs) => fs.writeFile(dest, bytes));
  console.log(`wrote ${file} ${box.width}x${box.height}`);
}

const vite = start("npx", ["vite", "--host", "127.0.0.1", "--port", "1420", "--strictPort"]);
const chrome = start(chromeBin, [
  "--headless=new",
  "--use-gl=angle",
  "--no-sandbox",
  "--no-first-run",
  "--disable-dev-shm-usage",
  "--remote-debugging-port=9222",
  "--user-data-dir=/tmp/hermes-avatar-chrome",
  "--window-size=1280,1800",
  "about:blank",
]);

try {
  await waitForHttp("http://127.0.0.1:1420/");
  await delay(400);
  const version = await fetch("http://127.0.0.1:9222/json/version").then((response) =>
    response.json(),
  );
  const cdp = await connect(version.webSocketDebuggerUrl);
  const { targetId } = await cdp.send("Target.createTarget", {
    url: "http://127.0.0.1:1420/#avatars",
  });
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  await cdp.send("Page.enable", {}, sessionId);
  await cdp.send("Runtime.enable", {}, sessionId);
  await delay(800);
  const ready = Date.now() + 15000;
  while (Date.now() < ready) {
    const found = await evaluate(
      cdp,
      sessionId,
      `document.querySelectorAll("[data-shot=shapes] .avatar-shape-card").length`,
    );
    if (found === 16) break;
    await delay(200);
  }
  const count = await evaluate(
    cdp,
    sessionId,
    `document.querySelectorAll("[data-shot=shapes] .avatar-shape-card").length`,
  );
  if (count !== 16) throw new Error(`expected 16 shapes, saw ${count}`);
  await shot(cdp, sessionId, "[data-shot=sidebar]", "light-sidebar-states.png", "light");
  await shot(cdp, sessionId, "[data-shot=sidebar]", "dark-sidebar-states.png", "dark");
  await evaluate(cdp, sessionId, `document.documentElement.dataset.theme = "light"`);
  await shot(cdp, sessionId, "[data-shot=offline]", "offline.png", "light");
  await shot(cdp, sessionId, "[data-shot=shapes]", "shapes-gallery.png", "light");
  await shot(cdp, sessionId, "[data-shot=chat]", "chat-working.png", "light");
  await shot(cdp, sessionId, "[data-shot=chat-tilt]", "chat-tilt.png", "light");
  cdp.close();
} finally {
  stop(vite);
  stop(chrome);
}
