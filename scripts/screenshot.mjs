/**
 * Drive the Vite preview against the mock gateway and save desktop and
 * phone screenshots. Uses the system Chrome DevTools protocol.
 *
 * HERMES_SHOTS picks another set: readme, readme-access, access, keys,
 * right-panel, rounded-frame or file-viewer. Only the two readme sets write to
 * docs/readme.
 */
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { inflateSync } from "node:zlib";
import WebSocket from "ws";

const chromeBin = process.env.CHROME ?? "/usr/bin/google-chrome-stable";
const root = new URL("..", import.meta.url);

function start(command, args, env = {}) {
  const child = spawn(command, args, {
    cwd: root,
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
    // Own process group, so stop() also ends grandchildren such as the vite
    // process that npx starts. Otherwise a failed run leaves port 1420 taken.
    detached: true,
  });
  child.stdout.on("data", (chunk) => process.stdout.write(chunk));
  child.stderr.on("data", (chunk) => process.stderr.write(chunk));
  return child;
}

function signal(child, name) {
  try {
    process.kill(-child.pid, name);
  } catch {
    child.kill(name);
  }
}

/** SIGTERM first so vite removes its dev-server lock, then SIGKILL what is left. */
async function stop(children) {
  for (const child of children) signal(child, "SIGTERM");
  await delay(1000);
  for (const child of children) signal(child, "SIGKILL");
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
  if (result.exceptionDetails) {
    throw new Error(JSON.stringify(result.exceptionDetails));
  }
  return result.result?.value;
}

function collectFrames(node, found = []) {
  if (node?.frame) found.push(node.frame);
  for (const child of node?.childFrames ?? []) collectFrames(child, found);
  return found;
}

function findDom(node, pred, found = []) {
  if (!node) return found;
  if (pred(node)) found.push(node);
  for (const child of node.children ?? []) findDom(child, pred, found);
  if (node.contentDocument) findDom(node.contentDocument, pred, found);
  for (const shadow of node.shadowRoots ?? []) findDom(shadow, pred, found);
  return found;
}

function attr(node, name) {
  const list = node.attributes ?? [];
  for (let index = 0; index < list.length; index += 2) {
    if (list[index] === name) return list[index + 1] ?? "";
  }
  return "";
}

async function domRoot(cdp, sessionId) {
  await cdp.send("DOM.enable", {}, sessionId);
  const { root } = await cdp.send("DOM.getDocument", { depth: -1, pierce: true }, sessionId);
  return root;
}

async function boxOf(cdp, sessionId, node) {
  const box = await cdp.send("DOM.getBoxModel", { nodeId: node.nodeId }, sessionId);
  const quad = box.model.content;
  return {
    x: (quad[0] + quad[2] + quad[4] + quad[6]) / 4,
    y: (quad[1] + quad[3] + quad[5] + quad[7]) / 4,
    top: Math.min(quad[1], quad[3], quad[5], quad[7]),
  };
}

async function clickPreviewAnchor(cdp, sessionId) {
  // Chrome hides sandboxed srcdoc documents from the parent DOM. With iframe
  // isolation disabled, the frame is addressable and its click handler runs.
  const tree = await cdp.send("Page.getFrameTree", {}, sessionId);
  const frames = collectFrames(tree.frameTree).filter((frame) => frame.url === "about:srcdoc");
  if (frames.length === 0) throw new Error("srcdoc frame missing");
  let anchor = null;
  for (const srcdoc of frames) {
    const world = await cdp.send(
      "Page.createIsolatedWorld",
      { frameId: srcdoc.id, grantUniveralAccess: true },
      sessionId,
    );
    const result = await cdp.send(
      "Runtime.evaluate",
      {
        expression: `(() => {
        const link = document.querySelector('a[href="#servicos"]');
        if (!link) return { ok: false, reason: "missing-anchor" };
        link.click();
        const heading = document.getElementById("servicos");
        const top = heading ? heading.getBoundingClientRect().top : 9999;
        const text = document.body ? document.body.innerText : "";
        // A tall panel can show the whole page but one screen, so the heading
        // cannot reach the top. Scrolled to the end also counts.
        const end = document.documentElement.scrollHeight - window.innerHeight;
        const reached = top < 80 || (window.scrollY > 0 && window.scrollY >= end - 1);
        return {
          ok: text.includes("Services") && text.includes("Planning") && reached && text.trim().length > 40,
          top,
          sample: text.slice(0, 180),
        };
      })()`,
        contextId: world.executionContextId,
        returnByValue: true,
      },
      sessionId,
    );
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    anchor = result.result?.value;
    const marked = await evaluate(
      cdp,
      sessionId,
      `(() => {
        const frame = document.querySelector('[data-testid=html-frame], [data-testid=document-frame]');
        return !!frame && frame.dataset.previewScroll === 'servicos';
      })()`,
    );
    if (marked) break;
  }
  if (!anchor?.ok) throw new Error(`anchor click blanked the preview ${JSON.stringify(anchor)}`);
  await waitFor(
    cdp,
    sessionId,
    `(() => {
      const frame = document.querySelector('[data-testid=html-frame], [data-testid=document-frame]');
      return !!frame && frame.dataset.previewScroll === 'servicos';
    })()`,
  );
}

function pngRows(bytes) {
  const png = Buffer.from(bytes);
  let pos = 8;
  let width = 0;
  let height = 0;
  const idat = [];
  while (pos < png.length) {
    const length = png.readUInt32BE(pos);
    const type = png.toString("latin1", pos + 4, pos + 8);
    const chunk = png.subarray(pos + 8, pos + 8 + length);
    pos += 12 + length;
    if (type === "IHDR") {
      width = chunk.readUInt32BE(0);
      height = chunk.readUInt32BE(4);
    } else if (type === "IDAT") idat.push(chunk);
    else if (type === "IEND") break;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const rows = [];
  let index = 0;
  let prev = Buffer.alloc(width * 3);
  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    if (pa <= pb && pa <= pc) return a;
    return pb <= pc ? b : c;
  };
  for (let y = 0; y < height; y += 1) {
    const filter = raw[index];
    index += 1;
    const row = Buffer.from(raw.subarray(index, index + width * 3));
    index += width * 3;
    for (let x = 0; x < row.length; x += 1) {
      const left = x >= 3 ? row[x - 3] : 0;
      const up = prev[x];
      const ul = x >= 3 ? prev[x - 3] : 0;
      if (filter === 1) row[x] = (row[x] + left) & 255;
      else if (filter === 2) row[x] = (row[x] + up) & 255;
      else if (filter === 3) row[x] = (row[x] + ((left + up) >> 1)) & 255;
      else if (filter === 4) row[x] = (row[x] + paeth(left, up, ul)) & 255;
    }
    prev = row;
    rows.push(row);
  }
  return rows;
}

async function assertAnchorShot(file) {
  const rows = pngRows(await readFile(file));
  let blueRows = 0;
  let dark = 0;
  for (let y = 120; y < 280; y += 1) {
    const row = rows[y];
    let blue = 0;
    for (let x = 40; x < 500; x += 1) {
      const r = row[x * 3];
      const g = row[x * 3 + 1];
      const b = row[x * 3 + 2];
      if (b > 140 && r < 90 && g < 120 && b > r + 60) blue += 1;
      if (r < 80 && g < 80 && b < 80) dark += 1;
    }
    if (blue > 80) blueRows += 1;
  }
  if (blueRows > 8 || dark < 40) {
    throw new Error(
      `anchor preview did not scroll inside the page blueRows=${blueRows} dark=${dark}`,
    );
  }
}

/**
 * Page expression for the background color a theme token resolves to, so
 * checks follow the tokens in styles.css instead of hard-coded rgb values.
 */
function tokenBackground(token) {
  return `(() => {
    const probe = document.createElement('div');
    probe.style.backgroundColor = 'var(${token})';
    document.body.appendChild(probe);
    const color = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return color;
  })()`;
}

/**
 * Page expression: the bot's turn is over. The mock keeps a subagent running in
 * the default chat, so the live line can stay up with only that background row.
 */
const turnIdle = `(() => {
  const live = document.querySelector('[data-testid=live-status]');
  return !live || live.innerText.trim() === 'Delegated work in progress';
})()`;

async function waitFor(cdp, sessionId, expression) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (await evaluate(cdp, sessionId, expression)) return;
    await delay(200);
  }
  const body = await evaluate(cdp, sessionId, "document.body ? document.body.innerText : ''");
  throw new Error(`timed out waiting for ${expression}\n${body}`);
}

async function shot(cdp, sessionId, file) {
  const captured = await cdp.send("Page.captureScreenshot", { format: "png" }, sessionId);
  await writeFile(file, Buffer.from(captured.data, "base64"));
}

/** Open the conversation side panel. Old tab names fold into Activity, Library, or settings. */
async function openPanel(cdp, sessionId, tab) {
  const open = await evaluate(
    cdp,
    sessionId,
    "!!document.querySelector('[data-testid=side-panel]')",
  );
  if (!open) {
    await evaluate(cdp, sessionId, "document.querySelector('[data-testid=panel-toggle]').click()");
    await waitFor(cdp, sessionId, "!!document.querySelector('[data-testid=side-panel]')");
  }
  if (tab === "bot" || tab === "room") {
    const shown = await evaluate(
      cdp,
      sessionId,
      "document.querySelector('[data-testid=panel-settings]')?.getAttribute('aria-pressed') === 'true'",
    );
    if (!shown) {
      await evaluate(
        cdp,
        sessionId,
        "document.querySelector('[data-testid=panel-settings]').click()",
      );
    }
    await waitFor(cdp, sessionId, "!!document.querySelector('[data-testid=panel-back]')");
    return;
  }
  const pane = tab === "files" || tab === "library" ? "library" : "activity";
  const inSettings = await evaluate(
    cdp,
    sessionId,
    "!!document.querySelector('[data-testid=panel-back]')",
  );
  if (inSettings) {
    await evaluate(cdp, sessionId, "document.querySelector('[data-testid=panel-back]').click()");
    await waitFor(cdp, sessionId, "!!document.querySelector('[data-testid=panel-tab-activity]')");
  }
  await evaluate(
    cdp,
    sessionId,
    `(() => {
      const button = document.querySelector('[data-testid=panel-tab-${pane}]');
      if (button && button.getAttribute('aria-selected') !== 'true') button.click();
      return !!button;
    })()`,
  );
  await waitFor(
    cdp,
    sessionId,
    `document.querySelector('[data-testid=panel-tab-${pane}]')?.getAttribute('aria-selected') === 'true'`,
  );
}

async function closePanel(cdp, sessionId) {
  const open = await evaluate(
    cdp,
    sessionId,
    "!!document.querySelector('[data-testid=side-panel]')",
  );
  if (!open) return;
  await evaluate(cdp, sessionId, "document.querySelector('[data-testid=panel-close]').click()");
  await waitFor(cdp, sessionId, "!document.querySelector('[data-testid=side-panel]')");
}

async function closeSettings(cdp, sessionId) {
  await evaluate(cdp, sessionId, "document.querySelector('[data-testid=settings-close]').click()");
  await waitFor(cdp, sessionId, "!document.querySelector('[data-testid=settings-close]')");
}

async function shotRoundedFrame(cdp, sessionId) {
  await mkdir(new URL("../docs/screenshots/rounded-frame/", import.meta.url), { recursive: true });
  await waitFor(
    cdp,
    sessionId,
    `(() => {
      const root = document.getElementById("root");
      if (!root) return false;
      const style = getComputedStyle(root);
      return style.borderTopLeftRadius === "12px"
        && style.borderTopWidth === "1px"
        && style.overflow === "hidden"
        && !!document.querySelector("[data-testid=window-controls]")
        && !!document.querySelector("[data-testid=resize-handles]")
        && !!document.querySelector("[data-testid=bot-pesquisa]");
    })()`,
  );
  await evaluate(cdp, sessionId, "document.querySelector('[data-testid=bot-pesquisa]').click()");
  await waitFor(cdp, sessionId, "document.body.innerText.includes('The trip notes are ready.')");
  await delay(250);
  const paint = async (theme, backdrop) => {
    await evaluate(
      cdp,
      sessionId,
      `document.documentElement.dataset.theme = ${JSON.stringify(theme)};
       document.documentElement.style.background = ${JSON.stringify(backdrop)};`,
    );
    await delay(200);
  };
  await paint("light", "#d7dae3");
  await shot(
    cdp,
    sessionId,
    new URL("../docs/screenshots/rounded-frame/light.png", import.meta.url),
  );
  await paint("dark", "#101114");
  await shot(
    cdp,
    sessionId,
    new URL("../docs/screenshots/rounded-frame/dark.png", import.meta.url),
  );
  await paint("light", "#d7dae3");
  await evaluate(cdp, sessionId, "document.querySelector('[data-testid=bot-default]').click()");
  await openPanel(cdp, sessionId, "history");
  await waitFor(cdp, sessionId, "!!document.querySelector('[data-testid=session-s-files] button')");
  await evaluate(
    cdp,
    sessionId,
    "document.querySelector('[data-testid=session-s-files] button').click()",
  );
  await closePanel(cdp, sessionId);
  await waitFor(
    cdp,
    sessionId,
    "!!document.querySelector('[data-testid=file-card]') && document.body.innerText.includes('notas.md')",
  );
  const opened = await evaluate(
    cdp,
    sessionId,
    `(() => {
      const card = [...document.querySelectorAll('[data-testid=file-card]')].find((node) => node.innerText.includes('notas.md'));
      const button = card && card.querySelector('[data-testid=file-preview]');
      if (!button) return false;
      button.click();
      return true;
    })()`,
  );
  if (!opened) throw new Error("notebook preview missing");
  await waitFor(
    cdp,
    sessionId,
    `(() => {
      const panel = document.querySelector('[data-testid=document-panel]');
      const bar = document.querySelector('.document-bar');
      const controls = document.querySelector('[data-testid=window-controls]');
      const close = document.querySelector('[data-testid=document-close]');
      const root = document.getElementById('root');
      if (!panel || !bar || !controls || !close || !root) return false;
      if (panel.dataset.kind !== 'markdown') return false;
      if (bar.getAttribute('data-tauri-drag-region') !== 'deep') return false;
      if (getComputedStyle(controls).display !== 'none') return false;
      const edge = root.getBoundingClientRect().right - close.getBoundingClientRect().right;
      const text = document.body.innerText;
      return edge >= 0 && edge < 48
        && text.includes('fictional');
    })()`,
  );
  await delay(300);
  await shot(
    cdp,
    sessionId,
    new URL("../docs/screenshots/rounded-frame/preview.png", import.meta.url),
  );
}

async function shotFileViewers(cdp, sessionId) {
  await mkdir(new URL("../docs/screenshots/file-viewer/", import.meta.url), { recursive: true });
  await waitFor(cdp, sessionId, "!!document.querySelector('[data-testid=panel-toggle]')");
  await openPanel(cdp, sessionId, "history");
  await waitFor(cdp, sessionId, "!!document.querySelector('[data-testid=session-s-files] button')");
  await evaluate(
    cdp,
    sessionId,
    "document.querySelector('[data-testid=session-s-files] button').click()",
  );
  await closePanel(cdp, sessionId);
  await waitFor(
    cdp,
    sessionId,
    "!!document.querySelector('[data-testid=file-card]') && document.body.innerText.includes('notas.md')",
  );
  await delay(300);

  const openNamed = async (name, ready) => {
    const opened = await evaluate(
      cdp,
      sessionId,
      `(() => {
        const card = [...document.querySelectorAll('[data-testid=file-card]')].find((node) => node.innerText.includes(${JSON.stringify(name)}));
        if (!card) return false;
        card.querySelector('[data-testid=file-preview]').click();
        return true;
      })()`,
    );
    if (!opened) throw new Error(`file card missing: ${name}`);
    await waitFor(cdp, sessionId, ready);
    await delay(450);
  };
  const closeDoc = async () => {
    await evaluate(
      cdp,
      sessionId,
      "document.querySelector('[data-testid=document-close]').click()",
    );
    await waitFor(cdp, sessionId, "!document.querySelector('[data-testid=document-panel]')");
  };
  const fileShot = (name) =>
    new URL(`../docs/screenshots/file-viewer/${name}.png`, import.meta.url);

  await openNamed(
    "notas.md",
    "document.querySelector('[data-testid=document-panel]')?.dataset.kind === 'markdown' && document.body.innerText.includes('Atlas field notes') && !!document.querySelector('.document-read table') && !!document.querySelector('[data-testid=document-latest]')",
  );
  await shot(cdp, sessionId, fileShot("markdown"));
  await closeDoc();

  await openNamed(
    "notebooks.pdf",
    "document.querySelector('[data-testid=document-panel]')?.dataset.kind === 'pdf' && !!document.querySelector('.pdf-page canvas') && document.querySelectorAll('[data-testid=pdf-thumbs] canvas').length >= 3",
  );
  await delay(300);
  await shot(cdp, sessionId, fileShot("pdf"));
  await closeDoc();

  await openNamed(
    "atlas.svg",
    "document.querySelector('[data-testid=document-panel]')?.dataset.kind === 'image' && !!document.querySelector('[data-testid=image-stage] img') && (document.querySelector('[data-testid=document-title]')?.textContent || '').includes('atlas.svg')",
  );
  await shot(cdp, sessionId, fileShot("image"));
  await closeDoc();

  await openNamed(
    "estimate.py",
    "document.querySelector('[data-testid=document-panel]')?.dataset.kind === 'code' && !!document.querySelector('[data-testid=code-sheet] .code-n') && document.body.innerText.includes('def lasts')",
  );
  await shot(cdp, sessionId, fileShot("code"));
  await closeDoc();

  await cdp.send(
    "Emulation.setDeviceMetricsOverride",
    { width: 390, height: 844, deviceScaleFactor: 2, mobile: true },
    sessionId,
  );
  await delay(250);
  await openNamed(
    "notas.md",
    "document.querySelector('[data-testid=document-panel]')?.dataset.kind === 'markdown' && getComputedStyle(document.querySelector('.document-panel')).position === 'fixed'",
  );
  await shot(cdp, sessionId, fileShot("mobile"));
}

async function shotRightPanel(cdp, sessionId) {
  await cdp.send(
    "Emulation.setDeviceMetricsOverride",
    { width: 1280, height: 1080, deviceScaleFactor: 1, mobile: false },
    sessionId,
  );
  await mkdir(new URL("../docs/screenshots/right-panel/", import.meta.url), { recursive: true });
  const file = (name) => new URL(`../docs/screenshots/right-panel/${name}.png`, import.meta.url);
  await waitFor(
    cdp,
    sessionId,
    "document.body.innerText.includes('Conectado') && !!document.querySelector('[data-testid=panel-toggle]')",
  );
  await openPanel(cdp, sessionId, "history");
  await waitFor(cdp, sessionId, "!!document.querySelector('[data-testid=session-s-files] button')");
  await evaluate(
    cdp,
    sessionId,
    "document.querySelector('[data-testid=session-s-files] button').click()",
  );
  await waitFor(cdp, sessionId, "document.body.innerText.includes('fictional')");
  await closePanel(cdp, sessionId);
  const paint = async (theme, backdrop) => {
    await evaluate(
      cdp,
      sessionId,
      `document.documentElement.dataset.theme = ${JSON.stringify(theme)};
       document.documentElement.style.background = ${JSON.stringify(backdrop)};`,
    );
    await delay(200);
  };
  await paint("light", "#d7dae3");
  await shot(cdp, sessionId, file("light-closed"));
  await openPanel(cdp, sessionId, "activity");
  await waitFor(
    cdp,
    sessionId,
    "document.body.innerText.includes('Subagentes') && document.body.innerText.includes('Collect the notebook notes') && document.body.innerText.includes('Tarefas programadas') && document.body.innerText.includes('Notebook files')",
  );
  await delay(250);
  await shot(cdp, sessionId, file("light-atividade"));
  await openPanel(cdp, sessionId, "library");
  await waitFor(
    cdp,
    sessionId,
    "!!document.querySelector('[data-testid=files-sheet]') && document.body.innerText.includes('notas.md') && document.body.innerText.includes('notebooks.pdf') && document.body.innerText.includes('Hoje')",
  );
  await delay(200);
  await shot(cdp, sessionId, file("light-biblioteca"));
  await evaluate(
    cdp,
    sessionId,
    `(() => {
      const input = document.querySelector('[data-testid=library-search]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(input, 'notas');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return input.value;
    })()`,
  );
  await waitFor(
    cdp,
    sessionId,
    `(() => {
      const pane = document.querySelector('[data-testid=files-sheet]');
      const text = pane ? pane.innerText : '';
      const input = document.querySelector('[data-testid=library-search]');
      return text.includes('notas.md') && !text.includes('notebooks.pdf') && input && input.value === 'notas';
    })()`,
  );
  await delay(200);
  await shot(cdp, sessionId, file("light-biblioteca-busca"));
  await openPanel(cdp, sessionId, "bot");
  await waitFor(
    cdp,
    sessionId,
    "document.body.innerText.includes('Editar bot') && document.body.innerText.includes('Salvar') && document.body.innerText.includes('Fechar') && !!document.querySelector('[data-testid=panel-back]')",
  );
  await delay(250);
  await shot(cdp, sessionId, file("light-config"));
  await paint("dark", "#101114");
  await openPanel(cdp, sessionId, "activity");
  await waitFor(cdp, sessionId, "document.body.innerText.includes('Subagentes')");
  await delay(200);
  await shot(cdp, sessionId, file("dark-atividade"));
  await closePanel(cdp, sessionId);
  await cdp.send(
    "Emulation.setDeviceMetricsOverride",
    { width: 390, height: 844, deviceScaleFactor: 2, mobile: true },
    sessionId,
  );
  await cdp.send("Page.navigate", { url: "http://127.0.0.1:1420/" }, sessionId);
  await waitFor(cdp, sessionId, "!!document.querySelector('[data-testid=demo-login]')");
  await evaluate(cdp, sessionId, "document.querySelector('[data-testid=demo-login]').click()");
  await waitFor(
    cdp,
    sessionId,
    "document.body.innerText.includes('Conectado') && getComputedStyle(document.querySelector('[data-testid=menu]')).display !== 'none'",
  );
  await paint("light", "#d7dae3");
  await openPanel(cdp, sessionId, "activity");
  await waitFor(
    cdp,
    sessionId,
    `(() => {
      const panel = document.querySelector('[data-testid=side-panel]');
      if (!panel) return false;
      const box = panel.getBoundingClientRect();
      return getComputedStyle(panel).position === 'fixed'
        && box.height > window.innerHeight * 0.9
        && box.top < 8
        && document.body.innerText.includes('Atividade');
    })()`,
  );
  await delay(250);
  await shot(cdp, sessionId, file("mobile"));
}

/**
 * Edit bot > Access: connectors, logins and MCP servers of the open bot, a row
 * menu, the app catalog, the login form, the Settings shortcut, dark, and a phone.
 */
async function shotAccess(cdp, sessionId) {
  await mkdir(new URL("../docs/screenshots/access/", import.meta.url), { recursive: true });
  const file = (name) => new URL(`../docs/screenshots/access/${name}.png`, import.meta.url);
  const click = (id) =>
    evaluate(cdp, sessionId, `document.querySelector('[data-testid="${id}"]').click()`);
  const scrollTo = (id) =>
    evaluate(
      cdp,
      sessionId,
      `document.querySelector('[data-testid="${id}"]').scrollIntoView({ block: 'start' })`,
    );
  const ready =
    "!!document.querySelector('[data-testid=connectors-list]') && document.body.innerText.includes('Gmail') && !!document.querySelector('[data-testid=passwords-list]') && !!document.querySelector('[data-testid=mcp-section]')";
  const open = async () => {
    await waitFor(cdp, sessionId, "!!document.querySelector('[data-testid=account-menu]')");
    await click("account-menu");
    await waitFor(cdp, sessionId, "!!document.querySelector('[data-testid=account-settings]')");
    await click("account-settings");
    await waitFor(cdp, sessionId, "!!document.querySelector('[data-testid=settings-access]')");
    await click("settings-access");
    await waitFor(cdp, sessionId, ready);
    await delay(300);
  };
  const size = (width, height, mobile) =>
    cdp.send(
      "Emulation.setDeviceMetricsOverride",
      { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile },
      sessionId,
    );
  // The sign-in opens a new tab; keep the screenshot on the app.
  await evaluate(cdp, sessionId, "window.open = () => null");
  await size(1280, 860, false);
  await waitFor(cdp, sessionId, "!!document.querySelector('[data-testid=account-menu]')");
  await click("account-menu");
  await waitFor(cdp, sessionId, "!!document.querySelector('[data-testid=account-settings]')");
  await click("account-settings");
  await waitFor(cdp, sessionId, "!!document.querySelector('[data-testid=settings-access]')");
  await delay(200);
  await shot(cdp, sessionId, file("desktop-settings-row"));
  await click("settings-access");
  await waitFor(cdp, sessionId, ready);
  await delay(300);
  await shot(cdp, sessionId, file("desktop-light-connectors"));
  await click("connectors-more-gmail");
  await delay(200);
  await shot(cdp, sessionId, file("desktop-light-row-menu"));
  await click("connectors-more-gmail");
  await scrollTo("passwords");
  await delay(200);
  await shot(cdp, sessionId, file("desktop-light-passwords"));
  await scrollTo("mcp-section");
  await delay(200);
  await shot(cdp, sessionId, file("desktop-light-mcp"));
  await click("connectors-add");
  await waitFor(cdp, sessionId, "!!document.querySelector('[data-testid=connectors-catalog]')");
  await delay(200);
  await shot(cdp, sessionId, file("desktop-light-catalog"));
  await click("connectors-back");
  await waitFor(cdp, sessionId, "!!document.querySelector('[data-testid=passwords-add]')");
  await click("passwords-add");
  await waitFor(cdp, sessionId, "!!document.querySelector('[data-testid=passwords-form]')");
  await delay(200);
  await shot(cdp, sessionId, file("desktop-light-add-login"));
  await click("passwords-form-close");
  await waitFor(cdp, sessionId, ready);
  await evaluate(cdp, sessionId, "document.documentElement.dataset.theme = 'dark'");
  await scrollTo("connectors");
  await delay(300);
  await shot(cdp, sessionId, file("desktop-dark-connectors"));
  await evaluate(cdp, sessionId, "document.documentElement.dataset.theme = 'light'");
  await click("panel-close");
  await size(390, 844, true);
  await delay(400);
  await open();
  await shot(cdp, sessionId, file("mobile-light-access"));
}

/** README: the Access tab of a bot, English, cropped to the side panel. */
async function shotReadmeAccess(cdp, sessionId) {
  const click = (id) =>
    evaluate(cdp, sessionId, `document.querySelector('[data-testid="${id}"]').click()`);
  await cdp.send(
    "Emulation.setDeviceMetricsOverride",
    { width: 1280, height: 900, deviceScaleFactor: 2, mobile: false },
    sessionId,
  );
  await waitFor(cdp, sessionId, "!!document.querySelector('[data-testid=account-menu]')");
  await click("account-menu");
  await waitFor(cdp, sessionId, "!!document.querySelector('[data-testid=account-settings]')");
  await click("account-settings");
  await waitFor(cdp, sessionId, "!!document.querySelector('[data-testid=settings-access]')");
  await click("settings-access");
  await waitFor(
    cdp,
    sessionId,
    "!!document.querySelector('[data-testid=connectors-list]') && document.body.innerText.includes('Gmail') && !!document.querySelector('[data-testid=passwords-list]')",
  );
  await delay(400);
  const box = await evaluate(
    cdp,
    sessionId,
    "(() => { const r = document.querySelector('[data-testid=side-panel]').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()",
  );
  const captured = await cdp.send(
    "Page.captureScreenshot",
    { format: "png", clip: { ...box, scale: 1 } },
    sessionId,
  );
  await writeFile(
    new URL("../docs/readme/access.png", import.meta.url),
    Buffer.from(captured.data, "base64"),
  );
}

/** The images that README.md shows, except access.png, cloud-signin.png and working.gif. */
async function shotReadme(cdp, sessionId) {
  const file = (name) => new URL(`../docs/readme/${name}.png`, import.meta.url);
  const click = (selector) =>
    evaluate(cdp, sessionId, `document.querySelector(${JSON.stringify(selector)}).click()`);
  const size = async (width, height, mobile) => {
    await cdp.send(
      "Emulation.setDeviceMetricsOverride",
      { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile },
      sessionId,
    );
    await delay(300);
  };
  // The answer with the table, the code and the document card, from its first line.
  const showAnswer = async () => {
    await evaluate(
      cdp,
      sessionId,
      `(() => {
        const list = document.querySelector('.transcript');
        const bubble = list.querySelector('.table-scroll').closest('.bubble');
        list.scrollTop += bubble.getBoundingClientRect().top - list.getBoundingClientRect().top - 16;
      })()`,
    );
    await delay(300);
  };
  await size(1280, 900, false);
  await shot(cdp, sessionId, file("signin"));
  await click("[data-testid=demo-login]");
  await size(1280, 800, false);
  await waitFor(
    cdp,
    sessionId,
    "!!document.querySelector('.transcript .table-scroll') && document.body.innerText.includes('Connected')",
  );
  // The first load scrolls to the newest message once the files settle.
  await delay(800);
  await showAnswer();
  await shot(cdp, sessionId, file("hero"));
  await click('[aria-label="Settings"]');
  await waitFor(cdp, sessionId, "!!document.querySelector('[data-testid=settings-open-general]')");
  await delay(200);
  await shot(cdp, sessionId, file("settings"));
  await closeSettings(cdp, sessionId);
  await size(390, 844, true);
  await showAnswer();
  await shot(cdp, sessionId, file("mobile-light"));
  await evaluate(cdp, sessionId, "document.documentElement.dataset.theme = 'dark'");
  await delay(300);
  await shot(cdp, sessionId, file("mobile-dark"));
  await evaluate(cdp, sessionId, "delete document.documentElement.dataset.theme");
  await click("[data-testid=menu]");
  await waitFor(
    cdp,
    sessionId,
    "document.querySelector('[data-testid=sidebar]').classList.contains('open')",
  );
  await delay(400);
  await shot(cdp, sessionId, file("mobile-drawer"));
}

/** Edit bot: Actions with a missing key, their providers and keys, then Access > Keys. */
async function shotKeys(cdp, sessionId) {
  const dir =
    process.env.HERMES_SHOT_DIR ?? new URL("../docs/screenshots/keys/", import.meta.url).pathname;
  await mkdir(dir, { recursive: true });
  const file = (name) => new URL(`file://${join(dir, `${name}.png`)}`);
  const click = (id) =>
    evaluate(cdp, sessionId, `document.querySelector('[data-testid="${id}"]').click()`);
  const has = (id) => `!!document.querySelector('[data-testid="${id}"]')`;
  /** Types into a field. The text goes in as a call argument, never as part of the code. */
  const type = async (id, value) => {
    const { result } = await cdp.send(
      "Runtime.evaluate",
      { expression: `document.querySelector('[data-testid="${id}"]')` },
      sessionId,
    );
    await cdp.send(
      "Runtime.callFunctionOn",
      {
        objectId: result.objectId,
        functionDeclaration:
          "function (text) { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(this, text); this.dispatchEvent(new Event('input', { bubbles: true })); }",
        arguments: [{ value }],
      },
      sessionId,
    );
  };
  const size = (width, height, mobile) =>
    cdp.send(
      "Emulation.setDeviceMetricsOverride",
      { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile },
      sessionId,
    );
  const openTools = async () => {
    await waitFor(cdp, sessionId, has("account-menu"));
    await click("account-menu");
    await waitFor(cdp, sessionId, has("account-settings"));
    await click("account-settings");
    await waitFor(cdp, sessionId, has("settings-access"));
    await click("settings-access");
    await waitFor(cdp, sessionId, has("settings-tools"));
    await click("settings-tools");
    await waitFor(cdp, sessionId, has("toolset-needs-key-browser"));
    await delay(300);
  };
  await evaluate(cdp, sessionId, "window.open = () => null");
  await size(1280, 860, false);
  await openTools();
  await shot(cdp, sessionId, file("01-desktop-acoes"));
  await click("toolset-providers-web");
  await waitFor(cdp, sessionId, has("provider-key-BRAVE_API_KEY"));
  await delay(300);
  await shot(cdp, sessionId, file("02-desktop-provedores-busca"));
  await type("provider-key-BRAVE_API_KEY", "bk_live_example");
  await click("provider-save-web-Brave Search");
  await waitFor(cdp, sessionId, `!${has("toolset-needs-key-web")}`);
  await delay(300);
  await shot(cdp, sessionId, file("03-desktop-chave-salva"));
  await click("provider-replace-BRAVE_API_KEY");
  await waitFor(cdp, sessionId, has("provider-key-BRAVE_API_KEY"));
  await delay(200);
  await shot(cdp, sessionId, file("03b-desktop-trocar-chave"));
  await click("provider-pick-web-Nous Subscription");
  await waitFor(cdp, sessionId, has("provider-agent-web-Nous Subscription"));
  await delay(300);
  await shot(cdp, sessionId, file("04-desktop-nous"));
  await click("provider-pick-web-Brave Search");
  await waitFor(cdp, sessionId, `!${has("provider-agent-web-Nous Subscription")}`);
  await click("toolset-providers-browser");
  await waitFor(cdp, sessionId, has("provider-key-BROWSERBASE_API_KEY"));
  await delay(300);
  await shot(cdp, sessionId, file("05-desktop-provedores-navegador"));
  // A typed key that was not saved stops the panel from closing until you choose.
  await type("provider-key-BROWSERBASE_API_KEY", "bb_live_example");
  await click("panel-close");
  await waitFor(cdp, sessionId, has("confirm-discard"));
  await delay(200);
  await shot(cdp, sessionId, file("05b-desktop-descartar-chave"));
  await click("keep-editing");
  await waitFor(
    cdp,
    sessionId,
    `document.querySelector('[data-testid="provider-key-BROWSERBASE_API_KEY"]')?.value === "bb_live_example"`,
  );
  await click("toolset-providers-browser");
  await click("toolset-providers-browser");
  await waitFor(cdp, sessionId, has("provider-key-BROWSERBASE_API_KEY"));
  await evaluate(cdp, sessionId, "document.documentElement.dataset.theme = 'dark'");
  await delay(400);
  await shot(cdp, sessionId, file("06-desktop-escuro-provedores"));
  await evaluate(cdp, sessionId, "document.documentElement.dataset.theme = 'light'");
  await click("settings-access");
  await waitFor(cdp, sessionId, has("keys-tools"));
  await delay(800);
  await evaluate(
    cdp,
    sessionId,
    "document.querySelector('[data-testid=keys-section]').scrollIntoView({ block: 'start' })",
  );
  await delay(300);
  await shot(cdp, sessionId, file("07-desktop-chaves"));
  await click("keys-set-TAVILY_API_KEY");
  await waitFor(cdp, sessionId, has("keys-form"));
  await type("keys-value", "tvly_live_example");
  await delay(200);
  await shot(cdp, sessionId, file("07b-desktop-definir-chave"));
  await click("keys-save");
  await waitFor(cdp, sessionId, has("keys-saved-TAVILY_API_KEY"));
  await click("keys-add");
  await waitFor(cdp, sessionId, has("keys-name"));
  await type("keys-name", "openai_api_key");
  await type("keys-value", "x");
  await click("keys-save");
  await delay(200);
  await evaluate(
    cdp,
    sessionId,
    "document.querySelector('[data-testid=keys-form]').scrollIntoView({ block: 'center' })",
  );
  await delay(200);
  await shot(cdp, sessionId, file("07c-desktop-chave-personalizada"));
  await type("keys-name", "MY_SCRIPT_TOKEN");
  await click("keys-save");
  await waitFor(cdp, sessionId, has("keys-row-MY_SCRIPT_TOKEN"));
  await click("panel-close");
  await size(390, 844, true);
  await delay(400);
  await openTools();
  await click("toolset-providers-browser");
  await waitFor(cdp, sessionId, has("provider-key-BROWSERBASE_API_KEY"));
  await delay(300);
  await evaluate(
    cdp,
    sessionId,
    "document.querySelector('[data-testid=providers-browser]').scrollIntoView({ block: 'center' })",
  );
  await delay(300);
  await shot(cdp, sessionId, file("08-celular-provedores"));
}

let failed = false;
const shotMode = process.env.HERMES_SHOTS ?? "";
const pageUrl =
  shotMode === "rounded-frame" || shotMode === "right-panel"
    ? "http://127.0.0.1:1420/?frameless"
    : "http://127.0.0.1:1420";
const mock = start("node", ["mock/gateway.mjs"], {
  PORT: "8787",
  // The connectors shots show a sign-in that is still waiting on the browser.
  ...(shotMode === "access" || shotMode === "readme-access"
    ? { HERMES_MOCK_HOLD_CONNECT: "1" }
    : {}),
  HERMES_MOCK_ALLOW_ORIGINS: "http://127.0.0.1:1420,http://localhost:1420",
});
const vite = start("npx", ["vite", "--host", "127.0.0.1", "--port", "1420", "--strictPort"]);
// A fresh profile per run. A shared one kept localStorage from the last run,
// such as an open side panel, and the default checks then saw a narrower chat.
const chromeProfile = await mkdtemp(join(tmpdir(), "hermes-chat-chrome-"));
const chrome = start(chromeBin, [
  "--headless=new",
  "--disable-gpu",
  "--no-sandbox",
  "--disable-features=IsolateSandboxedIframes",
  "--remote-debugging-port=9222",
  `--user-data-dir=${chromeProfile}`,
  "--window-size=1280,800",
]);

try {
  await waitForHttp("http://127.0.0.1:8787/mock/health");
  await waitForHttp("http://127.0.0.1:1420");
  await waitForHttp("http://127.0.0.1:9222/json/version");
  const version = await fetch("http://127.0.0.1:9222/json/version").then((response) =>
    response.json(),
  );
  const cdp = await connect(version.webSocketDebuggerUrl);
  const { targetId } = await cdp.send("Target.createTarget", { url: pageUrl });
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  await cdp.send("Page.enable", {}, sessionId);
  await cdp.send("Runtime.enable", {}, sessionId);
  await cdp.send(
    "Page.addScriptToEvaluateOnNewDocument",
    {
      source:
        shotMode === "right-panel"
          ? "try{localStorage.setItem('hermes-bot.locale','pt-BR');localStorage.setItem('hermes-bot.theme','light');localStorage.setItem('hermes.sidePanel.open','0');localStorage.setItem('hermes.sidePanel.tab','activity')}catch(e){}"
          : shotMode === "access" || shotMode === "keys"
            ? "try{localStorage.setItem('hermes-bot.locale','pt-BR');localStorage.setItem('hermes-bot.theme','light')}catch(e){}"
            : "try{localStorage.setItem('hermes-bot.locale','en')}catch(e){}",
    },
    sessionId,
  );
  await cdp.send("Page.reload", {}, sessionId);
  await cdp.send(
    "Emulation.setDeviceMetricsOverride",
    { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false },
    sessionId,
  );
  await waitFor(cdp, sessionId, "!!document.querySelector('[data-testid=demo-login]')");
  if (shotMode === "readme") {
    await shotReadme(cdp, sessionId);
    cdp.close();
    console.log("README screenshots written");
    throw Object.assign(new Error("SHOTS_DONE"), { shotsDone: true });
  }
  await evaluate(cdp, sessionId, "document.querySelector('[data-testid=demo-login]').click()");
  if (shotMode === "rounded-frame") {
    await shotRoundedFrame(cdp, sessionId);
    cdp.close();
    console.log("rounded frame screenshots written");
    throw Object.assign(new Error("SHOTS_DONE"), { shotsDone: true });
  }
  if (shotMode === "right-panel") {
    await shotRightPanel(cdp, sessionId);
    cdp.close();
    console.log("right panel screenshots written");
    throw Object.assign(new Error("SHOTS_DONE"), { shotsDone: true });
  }
  if (shotMode === "readme-access") {
    await shotReadmeAccess(cdp, sessionId);
    cdp.close();
    console.log("README access screenshot written");
    throw Object.assign(new Error("SHOTS_DONE"), { shotsDone: true });
  }
  if (shotMode === "keys") {
    await shotKeys(cdp, sessionId);
    cdp.close();
    console.log("keys screenshots written");
    throw Object.assign(new Error("SHOTS_DONE"), { shotsDone: true });
  }
  if (shotMode === "access") {
    await shotAccess(cdp, sessionId);
    cdp.close();
    console.log("access screenshots written");
    throw Object.assign(new Error("SHOTS_DONE"), { shotsDone: true });
  }
  if (shotMode === "file-viewer") {
    await shotFileViewers(cdp, sessionId);
    cdp.close();
    console.log("file viewer screenshots written");
    throw Object.assign(new Error("SHOTS_DONE"), { shotsDone: true });
  }
  await waitFor(
    cdp,
    sessionId,
    `(() => {
    const bubble = document.querySelector('.bubble.assistant');
    if (!bubble) return false;
    const headers = [...bubble.querySelectorAll('th')];
    if (headers.length < 4) return false;
    const box = bubble.getBoundingClientRect();
    const visible = headers.every((cell) => {
      const rect = cell.getBoundingClientRect();
      return rect.width > 8 && rect.left >= box.left - 1 && rect.right <= box.right + 1;
    });
    const side = getComputedStyle(document.querySelector('.sidebar')).backgroundColor;
    const chat = getComputedStyle(document.querySelector('.chat')).backgroundColor;
    const code = getComputedStyle(bubble.querySelector('pre')).backgroundColor;
    const text = document.body.innerText;
    return visible
      && !!bubble.querySelector('.table-scroll')
      && side === ${tokenBackground("--bg-2")}
      && chat === ${tokenBackground("--bg")}
      && code === ${tokenBackground("--bg")}
      && text.includes('One continuous history')
      && text.includes('Where it shows')
      // An idle bot's sidebar row shows its description, not its last reply.
      && text.includes('Looks up notes and comparisons')
      && !text.includes('You are my personal assistant')
      && !text.includes('::preview')
      && !text.includes('Escreveu')
      && !text.includes('Pensou')
      && !text.includes('Usou')
      && !!document.querySelector('[data-testid=inline-preview]')
      && !document.querySelector('.bubble.user [data-testid=reply]')
      && !!document.querySelector('.assistant-wrap [data-testid=reply]');
  })()`,
  );
  await mkdir(new URL("../docs/screenshots/", import.meta.url), { recursive: true });
  const desktopShot = new URL("../docs/screenshots/desktop.png", import.meta.url);
  await shot(cdp, sessionId, desktopShot);
  await evaluate(
    cdp,
    sessionId,
    "document.querySelector('[data-testid=inline-preview]').scrollIntoView({block:'start'})",
  );
  await delay(500);
  await shot(
    cdp,
    sessionId,
    new URL("../docs/screenshots/desktop-inline-preview.png", import.meta.url),
  );
  await evaluate(cdp, sessionId, "document.querySelector('.transcript').scrollTop = 0");
  await evaluate(
    cdp,
    sessionId,
    "document.querySelector('[data-testid=edit-bot-pesquisa]').click()",
  );
  await waitFor(
    cdp,
    sessionId,
    "!!document.querySelector('[data-testid=edit-bot-action-pesquisa]')",
  );
  await evaluate(
    cdp,
    sessionId,
    "document.querySelector('[data-testid=edit-bot-action-pesquisa]').click()",
  );
  await waitFor(
    cdp,
    sessionId,
    `(() => {
    const dialog = document.querySelector('[data-testid=edit-bot-dialog]');
    const name = document.querySelector('[data-testid=edit-bot-name]');
    const avatar = document.querySelector('[data-testid=edit-avatar]');
    const swatches = document.querySelectorAll('.swatch');
    return !!dialog
      && name && !name.disabled
      && swatches.length >= 12
      && !!document.querySelector('.swatch.selected')
      && !!avatar
      && document.body.innerText.includes('Lowercase letters')
      && document.body.innerText.includes('Close')
      && document.body.innerText.includes('Save');
  })()`,
  );
  await evaluate(cdp, sessionId, "document.querySelector('[data-testid=swatch-teal]').click()");
  await shot(cdp, sessionId, new URL("../docs/screenshots/edit-bot.png", import.meta.url));
  await evaluate(
    cdp,
    sessionId,
    "(async () => { document.querySelector('[data-testid=edit-bot-close]').click(); await new Promise((done) => setTimeout(done, 80)); document.querySelector('[data-testid=discard-changes]')?.click(); })()",
  );
  await waitFor(cdp, sessionId, "!document.querySelector('[data-testid=edit-bot-dialog]')");
  await evaluate(cdp, sessionId, "document.querySelector('[aria-label=\"Settings\"]').click()");
  await waitFor(cdp, sessionId, "!!document.querySelector('[data-testid=settings-open-general]')");
  await evaluate(
    cdp,
    sessionId,
    "document.querySelector('[data-testid=settings-open-general]').click()",
  );
  await waitFor(
    cdp,
    sessionId,
    "!!document.querySelector('[data-testid=settings-general]') && document.body.innerText.includes('Language')",
  );
  await closeSettings(cdp, sessionId);
  await evaluate(
    cdp,
    sessionId,
    "document.querySelector('[data-testid=\"room-room-planejamento\"]').click()",
  );
  await waitFor(
    cdp,
    sessionId,
    "document.body.innerText.includes('Hermes: I can start with the scope.') && document.body.innerText.includes('Hermes, Pesquisa') && !!document.querySelector('.bubble-who') && !document.body.innerText.includes('Escreveu') && !document.body.innerText.includes('Pensou')",
  );
  await openPanel(cdp, sessionId, "room");
  await waitFor(
    cdp,
    sessionId,
    "document.body.innerText.includes('Disband room') && document.body.innerText.includes('Stop the room') && document.body.innerText.includes('Rename')",
  );
  await shot(cdp, sessionId, new URL("../docs/screenshots/desktop-room.png", import.meta.url));
  await evaluate(
    cdp,
    sessionId,
    "document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))",
  );
  await evaluate(cdp, sessionId, "document.querySelector('[data-testid=\"bot-default\"]').click()");
  await waitFor(cdp, sessionId, "document.body.innerText.includes('I can chat')");
  await openPanel(cdp, sessionId, "tasks");
  await waitFor(
    cdp,
    sessionId,
    `(() => {
    const text = document.body.innerText;
    return !!document.querySelector('[data-testid=tasks-panel]')
      && !!document.querySelector('[data-testid=busy-default]')
      && !!document.querySelector('[data-testid=delegation-group]')
      && text.includes('Subagents')
      && text.includes('Collect the notebook notes')
      && text.includes('sleep 120 && echo ready')
      && text.includes('Delegation')
      && !text.includes('deleg_ca19d1eb')
      && !text.includes('Árvore de delegação')
      && text.includes('Morning briefing')
      && text.includes('Weekdays at 09:00');
  })()`,
  );
  await delay(300);
  const tasksShot = new URL("../docs/screenshots/desktop-tasks.png", import.meta.url);
  await shot(cdp, sessionId, tasksShot);
  await closePanel(cdp, sessionId);

  await cdp.send(
    "Emulation.setDeviceMetricsOverride",
    { width: 390, height: 844, deviceScaleFactor: 2, mobile: true },
    sessionId,
  );
  await delay(250);
  await waitFor(
    cdp,
    sessionId,
    `(() => {
    const bubble = document.querySelector('.bubble.assistant');
    const pre = bubble && bubble.querySelector('pre');
    if (!pre) return false;
    const box = bubble.getBoundingClientRect();
    const rect = pre.getBoundingClientRect();
    const scroll = bubble.querySelector('.table-scroll');
    if (!scroll) return false;
    const scrollBox = scroll.getBoundingClientRect();
    const headers = [...bubble.querySelectorAll('th')];
    const contentRight = scrollBox.left + scroll.scrollWidth;
    const headersInScroller = headers.length >= 4 && headers.every((cell) => {
      const rect = cell.getBoundingClientRect();
      return rect.width > 8 && rect.left >= scrollBox.left - 1 && rect.right <= contentRight + 2;
    });
    const scrollFits = scrollBox.left >= box.left - 1 && scrollBox.right <= box.right + 1;
    const preFits = rect.right <= box.right + 1 && rect.left >= box.left - 1;
    return headersInScroller && scrollFits && preFits && pre.scrollWidth >= pre.clientWidth;
  })()`,
  );
  await evaluate(
    cdp,
    sessionId,
    "document.querySelector('.transcript').scrollTop = document.querySelector('.transcript').scrollHeight",
  );
  const mobileShot = new URL("../docs/screenshots/mobile.png", import.meta.url);
  await shot(cdp, sessionId, mobileShot);
  await evaluate(cdp, sessionId, "document.querySelector('[data-testid=menu]').click()");
  await waitFor(
    cdp,
    sessionId,
    "document.querySelector('[data-testid=sidebar]').classList.contains('open')",
  );
  await delay(400);
  const drawerShot = new URL("../docs/screenshots/mobile-drawer.png", import.meta.url);
  await shot(cdp, sessionId, drawerShot);
  await evaluate(cdp, sessionId, "document.querySelector('.scrim')?.click()");
  await openPanel(cdp, sessionId, "tasks");
  await waitFor(
    cdp,
    sessionId,
    "!!document.querySelector('[data-testid=tasks-panel]') && document.body.innerText.includes('Collect the notebook notes') && document.body.innerText.includes('Morning briefing')",
  );
  await delay(300);
  const mobileTasksShot = new URL("../docs/screenshots/mobile-tasks.png", import.meta.url);
  await shot(cdp, sessionId, mobileTasksShot);
  await closePanel(cdp, sessionId);
  await cdp.send(
    "Emulation.setDeviceMetricsOverride",
    { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false },
    sessionId,
  );
  await delay(250);

  await evaluate(cdp, sessionId, "document.querySelector('[data-testid=attach-open]').click()");
  await waitFor(
    cdp,
    sessionId,
    `(() => {
    const menu = document.querySelector('[data-testid=attach-menu]');
    if (!menu) return false;
    const text = menu.innerText;
    const labels = ['Files…', 'Folder…', 'Images…', 'Paste image', 'URL…', 'Prompt snippets…'];
    return labels.every((label) => text.includes(label)) && text.includes('@') && !/^ATTACH$/m.test(text);
  })()`,
  );
  await shot(cdp, sessionId, new URL("../docs/screenshots/desktop-attach.png", import.meta.url));
  await evaluate(cdp, sessionId, "document.querySelector('[data-testid=attach-open]').click()");
  await waitFor(cdp, sessionId, "!document.querySelector('[data-testid=attach-menu]')");

  await evaluate(
    cdp,
    sessionId,
    `(() => {
      const box = document.querySelector('[data-testid=composer]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
      setter.call(box, 'STATUS');
      box.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`,
  );
  await waitFor(
    cdp,
    sessionId,
    "document.querySelector('[data-testid=send]') && !document.querySelector('[data-testid=send]').disabled",
  );
  await evaluate(cdp, sessionId, "document.querySelector('[data-testid=send]').click()");
  await waitFor(
    cdp,
    sessionId,
    // Thinking then writing is two steps, so the line shows the long phrase.
    "/Writing jogo_adivinha\\.py|Writing a file|Working on it/.test(document.querySelector('[data-testid=live-status]')?.innerText ?? '')",
  );
  const statusShot = new URL("../docs/screenshots/desktop-status.png", import.meta.url);
  await shot(cdp, sessionId, statusShot);
  await evaluate(
    cdp,
    sessionId,
    `(() => {
      const box = document.querySelector('[data-testid=composer]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
      setter.call(box, 'ajusta o tom');
      box.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`,
  );
  await waitFor(
    cdp,
    sessionId,
    "document.querySelector('[data-testid=send]') && !document.querySelector('[data-testid=send]').disabled",
  );
  await evaluate(cdp, sessionId, "document.querySelector('[data-testid=send]').click()");
  await waitFor(
    cdp,
    sessionId,
    "!!document.querySelector('[data-testid=send-modes]') && document.body.innerText.includes('Steer the reply') && document.body.innerText.includes('Queue') && document.body.innerText.includes('Stop and send')",
  );
  await shot(cdp, sessionId, new URL("../docs/screenshots/desktop-steer.png", import.meta.url));
  await evaluate(
    cdp,
    sessionId,
    "document.querySelector('[data-testid=composer]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))",
  );
  await evaluate(
    cdp,
    sessionId,
    `(() => {
      const box = document.querySelector('[data-testid=composer]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
      setter.call(box, '');
      box.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`,
  );
  await waitFor(
    cdp,
    sessionId,
    `document.body.innerText.includes('Got it: STATUS') && ${turnIdle}`,
  );

  await evaluate(
    cdp,
    sessionId,
    `(() => {
      const box = document.querySelector('[data-testid=composer]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
      setter.call(box, 'NEEDS_APPROVAL list files');
      box.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`,
  );
  await waitFor(
    cdp,
    sessionId,
    "document.querySelector('[data-testid=send]') && !document.querySelector('[data-testid=send]').disabled",
  );
  await evaluate(cdp, sessionId, "document.querySelector('[data-testid=send]').click()");
  await waitFor(cdp, sessionId, "!!document.querySelector('[data-testid=approval]')");
  await waitFor(cdp, sessionId, "document.body.innerText.includes('Approve once')");
  await shot(cdp, sessionId, new URL("../docs/screenshots/desktop-approval.png", import.meta.url));

  await evaluate(cdp, sessionId, "document.querySelector('[data-testid=reply]').click()");
  await waitFor(cdp, sessionId, "!!document.querySelector('[data-testid=quote-bar]')");
  const replyShot = new URL("../docs/screenshots/desktop-reply.png", import.meta.url);
  await shot(cdp, sessionId, replyShot);
  await cdp.send(
    "Emulation.setDeviceMetricsOverride",
    { width: 390, height: 844, deviceScaleFactor: 2, mobile: true },
    sessionId,
  );
  await delay(250);
  const mobileReply = new URL("../docs/screenshots/0.5.1-mobile-reply-after.png", import.meta.url);
  await shot(cdp, sessionId, mobileReply);
  await cdp.send(
    "Emulation.setDeviceMetricsOverride",
    { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false },
    sessionId,
  );
  await delay(200);
  await evaluate(cdp, sessionId, "document.querySelector('[data-testid=file-preview]').click()");
  await waitFor(cdp, sessionId, "!!document.querySelector('[data-testid=document-panel] canvas')");
  await openPanel(cdp, sessionId, "tasks");
  await delay(600);
  await evaluate(
    cdp,
    sessionId,
    "window.__pdfRenders = document.querySelector('[data-testid=document-panel]').dataset.renders || '0'",
  );
  await delay(3200);
  await waitFor(
    cdp,
    sessionId,
    `(() => {
    const viewer = document.querySelector('[data-testid=document-panel]');
    const renders = Number(viewer && viewer.dataset.renders);
    const first = Number(window.__pdfRenders);
    return !!viewer && renders >= 1 && renders === first && renders < 6;
  })()`,
  );
  await shot(cdp, sessionId, new URL("../docs/screenshots/desktop-file.png", import.meta.url));
  await evaluate(cdp, sessionId, "document.querySelector('[data-testid=document-close]').click()");
  await closePanel(cdp, sessionId);
  await evaluate(
    cdp,
    sessionId,
    `(() => {
    const card = [...document.querySelectorAll('[data-testid=file-card]')].find((node) => node.innerText.includes('index.html'));
    card.querySelector('[data-testid=file-preview]').click();
    return true;
  })()`,
  );
  await waitFor(
    cdp,
    sessionId,
    `(() => {
    const frame = document.querySelector('[data-testid=document-frame]');
    if (!frame) return false;
    const sandbox = frame.getAttribute('sandbox') || '';
    const srcdoc = frame.getAttribute('srcdoc') || '';
    const visual = document.querySelector('[data-testid=document-view]');
    return sandbox === 'allow-scripts allow-forms allow-popups'
      && !sandbox.includes('allow-same-origin')
      && !sandbox.includes('allow-top-navigation')
      && srcdoc.includes('Hermes page')
      && srcdoc.includes('Content-Security-Policy')
      && srcdoc.includes('color:#2a3cc7')
      && visual && visual.getAttribute('aria-pressed') === 'true';
  })()`,
  );
  await evaluate(cdp, sessionId, "document.querySelector('[data-testid=document-code]').click()");
  await waitFor(
    cdp,
    sessionId,
    `(() => {
    const code = document.querySelector('[data-testid=document-source]');
    return !!code && code.innerText.includes('<h1') && !document.querySelector('[data-testid=document-frame]');
  })()`,
  );
  await evaluate(cdp, sessionId, "document.querySelector('[data-testid=document-view]').click()");
  await waitFor(cdp, sessionId, "!!document.querySelector('[data-testid=document-frame]')");
  await delay(400);
  await shot(cdp, sessionId, new URL("../docs/screenshots/desktop-html.png", import.meta.url));
  await clickPreviewAnchor(cdp, sessionId);
  await delay(300);
  const anchorShot = new URL("../docs/screenshots/desktop-html-anchor.png", import.meta.url);
  await shot(cdp, sessionId, anchorShot);
  await assertAnchorShot(anchorShot);
  await evaluate(cdp, sessionId, "document.querySelector('[data-testid=document-close]').click()");
  await evaluate(
    cdp,
    sessionId,
    "[...document.querySelectorAll('button')].find((node) => node.textContent.trim() === 'Approve once')?.click()",
  );
  await waitFor(cdp, sessionId, `!document.querySelector('[data-testid=approval]') && ${turnIdle}`);
  await evaluate(
    cdp,
    sessionId,
    "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))",
  );
  await waitFor(cdp, sessionId, "!document.querySelector('[data-testid=send-modes]')");
  await evaluate(cdp, sessionId, "document.querySelector('[data-testid=model-open]').click()");
  await waitFor(
    cdp,
    sessionId,
    "!!document.querySelector('[data-testid=model-menu]') && document.body.innerText.includes('Mock') && document.body.innerText.includes('Fast mode')",
  );
  const modelShot = new URL("../docs/screenshots/desktop-model.png", import.meta.url);
  await shot(cdp, sessionId, modelShot);
  await evaluate(
    cdp,
    sessionId,
    `(() => {
      const input = document.querySelector('[data-testid=model-search]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(input, 'mock');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`,
  );
  await delay(200);
  await shot(
    cdp,
    sessionId,
    new URL("../docs/screenshots/model-picker/desktop-search.png", import.meta.url),
  );
  await cdp.send(
    "Emulation.setDeviceMetricsOverride",
    { width: 390, height: 844, deviceScaleFactor: 2, mobile: true },
    sessionId,
  );
  await delay(250);
  await shot(
    cdp,
    sessionId,
    new URL("../docs/screenshots/model-picker/phone-after.png", import.meta.url),
  );
  await evaluate(cdp, sessionId, "document.querySelector('[data-testid=model-open]').click()");
  await waitFor(cdp, sessionId, "!document.querySelector('[data-testid=model-menu]')");
  await shot(
    cdp,
    sessionId,
    new URL("../docs/screenshots/model-picker/phone-before.png", import.meta.url),
  );
  await cdp.send(
    "Emulation.setDeviceMetricsOverride",
    { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false },
    sessionId,
  );
  await delay(200);
  await shot(
    cdp,
    sessionId,
    new URL("../docs/screenshots/model-picker/desktop-before.png", import.meta.url),
  );
  await evaluate(
    cdp,
    sessionId,
    "document.querySelector('[data-testid=quote-bar] button')?.click()",
  );
  await waitFor(cdp, sessionId, "!document.querySelector('[data-testid=quote-bar]')");
  await evaluate(
    cdp,
    sessionId,
    `(() => {
      const box = document.querySelector('[data-testid=composer]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
      setter.call(box, 'NEEDS_CLARIFY');
      box.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`,
  );
  await evaluate(cdp, sessionId, "document.querySelector('[data-testid=send]').click()");
  await waitFor(
    cdp,
    sessionId,
    "!!document.querySelector('[data-testid=clarify]') && document.body.innerText.includes('What is the deadline?')",
  );
  await shot(cdp, sessionId, new URL("../docs/screenshots/desktop-clarify.png", import.meta.url));
  await cdp.send(
    "Emulation.setDeviceMetricsOverride",
    { width: 390, height: 844, deviceScaleFactor: 2, mobile: true },
    sessionId,
  );
  await delay(250);
  await evaluate(
    cdp,
    sessionId,
    "document.querySelector('[data-testid=clarify]').scrollIntoView({block:'center'})",
  );
  await shot(cdp, sessionId, new URL("../docs/screenshots/mobile-clarify.png", import.meta.url));
  await cdp.send(
    "Emulation.setDeviceMetricsOverride",
    { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false },
    sessionId,
  );
  await delay(200);
  await evaluate(
    cdp,
    sessionId,
    `(() => {
      const input = document.querySelector('[data-testid=clarify] input');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(input, 'sexta');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.form.requestSubmit();
      return true;
    })()`,
  );
  await waitFor(cdp, sessionId, "!document.querySelector('[data-testid=clarify]')");
  await waitFor(
    cdp,
    sessionId,
    `document.body.innerText.includes('Got it: NEEDS_CLARIFY') && ${turnIdle}`,
  );
  await evaluate(
    cdp,
    sessionId,
    `(() => {
      const box = document.querySelector('[data-testid=composer]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
      setter.call(box, 'NEEDS_SECRET');
      box.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`,
  );
  await waitFor(
    cdp,
    sessionId,
    "document.querySelector('[data-testid=send]') && !document.querySelector('[data-testid=send]').disabled",
  );
  await evaluate(cdp, sessionId, "document.querySelector('[data-testid=send]').click()");
  await waitFor(
    cdp,
    sessionId,
    "!!document.querySelector('[data-testid=secret-input]') && document.querySelector('[data-testid=secret-input]').type === 'password'",
  );
  await shot(cdp, sessionId, new URL("../docs/screenshots/desktop-secret.png", import.meta.url));
  await evaluate(
    cdp,
    sessionId,
    `(() => {
      const input = document.querySelector('[data-testid=secret-input]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(input, 'nao-mostrar');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.form.requestSubmit();
      return true;
    })()`,
  );
  await waitFor(
    cdp,
    sessionId,
    "!document.querySelector('[data-testid=secret]') && !document.body.innerText.includes('nao-mostrar')",
  );
  await waitFor(
    cdp,
    sessionId,
    `document.body.innerText.includes('Got it: NEEDS_SECRET') && ${turnIdle}`,
  );
  await evaluate(
    cdp,
    sessionId,
    `(() => {
      const box = document.querySelector('[data-testid=composer]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
      box.focus();
      setter.call(box, '/he');
      box.dispatchEvent(new Event('input', { bubbles: true }));
      return document.activeElement === box;
    })()`,
  );
  await waitFor(
    cdp,
    sessionId,
    "!!document.querySelector('[data-testid=slash-list]') && document.body.innerText.includes('/help')",
  );
  await shot(cdp, sessionId, new URL("../docs/screenshots/desktop-slash.png", import.meta.url));
  await evaluate(
    cdp,
    sessionId,
    "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))",
  );
  await waitFor(cdp, sessionId, "!document.querySelector('[data-testid=slash-list]')");
  await openPanel(cdp, sessionId, "history");
  await waitFor(
    cdp,
    sessionId,
    "!!document.querySelector('[data-testid=history-list]') && document.body.innerText.includes('Old quote') && document.body.innerText.includes('Archived notes')",
  );
  await shot(cdp, sessionId, new URL("../docs/screenshots/desktop-history.png", import.meta.url));
  await closePanel(cdp, sessionId);
  await openPanel(cdp, sessionId, "bot");
  await waitFor(
    cdp,
    sessionId,
    `(() => {
    const dialog = document.querySelector('[data-testid=edit-bot-dialog]');
    return !!dialog
      && !!document.querySelector('[data-testid=edit-bot-name]')
      && !document.querySelector('[data-testid=slash-list]')
      && !document.querySelector('[data-testid=attach-menu]')
      && !document.querySelector('[data-testid=send-modes]')
      && !document.querySelector('[data-testid=model-menu]');
  })()`,
  );
  await shot(cdp, sessionId, new URL("../docs/screenshots/desktop-edit-bot.png", import.meta.url));
  await evaluate(cdp, sessionId, "document.querySelector('[data-testid=settings-tools]').click()");
  await waitFor(cdp, sessionId, "!!document.querySelector('[data-testid=skill-pesquisa]')");
  await shot(cdp, sessionId, new URL("../docs/screenshots/desktop-settings.png", import.meta.url));
  await evaluate(cdp, sessionId, "document.querySelector('[data-testid=settings-soul]').click()");
  await waitFor(
    cdp,
    sessionId,
    `(() => {
    const soul = document.querySelector('[data-testid=soul-input]');
    const tab = document.querySelector('[data-testid=settings-profile]');
    const style = tab ? getComputedStyle(tab) : null;
    return !!soul && soul.value.includes('Hermes')
      && !!document.querySelector('[data-testid=profile-model-open]')
      && !document.querySelector('[data-testid=edit-bot-dialog] select')
      && !!style && style.borderTopWidth === '0px';
  })()`,
  );
  await evaluate(
    cdp,
    sessionId,
    "document.querySelector('[data-testid=profile-model-open]').click()",
  );
  await waitFor(
    cdp,
    sessionId,
    "!!document.querySelector('[data-testid=profile-model-mock-model][aria-selected=true]') && !!document.querySelector('[data-testid=model-provider-other]')",
  );
  await shot(cdp, sessionId, new URL("../docs/screenshots/desktop-soul.png", import.meta.url));
  await shot(
    cdp,
    sessionId,
    new URL("../docs/screenshots/desktop-model-persona.png", import.meta.url),
  );
  await evaluate(
    cdp,
    sessionId,
    "(async () => { document.querySelector('[data-testid=edit-bot-close]').click(); await new Promise((done) => setTimeout(done, 80)); document.querySelector('[data-testid=discard-changes]')?.click(); })()",
  );
  await waitFor(cdp, sessionId, "!document.querySelector('[data-testid=edit-bot-dialog]')");
  await evaluate(
    cdp,
    sessionId,
    "document.querySelector('[data-testid=edit-bot-pesquisa]').click()",
  );
  await waitFor(
    cdp,
    sessionId,
    "!!document.querySelector('[data-testid=edit-bot-action-pesquisa]')",
  );
  await evaluate(
    cdp,
    sessionId,
    "document.querySelector('[data-testid=edit-bot-action-pesquisa]').click()",
  );
  await waitFor(
    cdp,
    sessionId,
    "!!document.querySelector('[data-testid=delete-bot]') && !document.querySelector('[data-testid=slash-list]')",
  );
  await evaluate(cdp, sessionId, "document.querySelector('[data-testid=delete-bot]').click()");
  await waitFor(
    cdp,
    sessionId,
    "!!document.querySelector('[data-testid=confirm-delete-bot]') && document.body.innerText.includes('pesquisa') && document.querySelector('[data-testid=delete-bot-confirm]').disabled",
  );
  await shot(
    cdp,
    sessionId,
    new URL("../docs/screenshots/desktop-delete-bot.png", import.meta.url),
  );
  await evaluate(
    cdp,
    sessionId,
    "(async () => { document.querySelector('[data-testid=edit-bot-close]').click(); await new Promise((done) => setTimeout(done, 80)); document.querySelector('[data-testid=discard-changes]')?.click(); })()",
  );
  await waitFor(cdp, sessionId, "!document.querySelector('[data-testid=edit-bot-dialog]')");
  await cdp.send(
    "Emulation.setDeviceMetricsOverride",
    { width: 390, height: 844, deviceScaleFactor: 2, mobile: true },
    sessionId,
  );
  await delay(250);
  await openPanel(cdp, sessionId, "bot");
  await waitFor(
    cdp,
    sessionId,
    `(() => {
    const panel = document.querySelector('[data-testid=side-panel]');
    if (!panel || !document.querySelector('[data-testid=edit-bot-name]')) return false;
    const box = panel.getBoundingClientRect();
    return box.height > window.innerHeight * 0.9 && box.width > window.innerWidth * 0.95
      && !document.querySelector('[data-testid=slash-list]');
  })()`,
  );
  await shot(
    cdp,
    sessionId,
    new URL("../docs/screenshots/mobile-edit-profile.png", import.meta.url),
  );
  await evaluate(cdp, sessionId, "document.querySelector('[data-testid=settings-tools]').click()");
  await waitFor(
    cdp,
    sessionId,
    "!!document.querySelector('[data-testid=tools-search]') && !!document.querySelector('[data-testid=skill-pesquisa]')",
  );
  await shot(cdp, sessionId, new URL("../docs/screenshots/mobile-edit-tools.png", import.meta.url));
  await evaluate(cdp, sessionId, "document.querySelector('[data-testid=settings-soul]').click()");
  await waitFor(
    cdp,
    sessionId,
    // The panel edits the bot that is open, which is Pesquisa by this step.
    "/^You are (Hermes|Pesquisa)/.test(document.querySelector('[data-testid=soul-input]')?.value ?? '')",
  );
  await shot(cdp, sessionId, new URL("../docs/screenshots/mobile-edit-soul.png", import.meta.url));
  await evaluate(
    cdp,
    sessionId,
    "(async () => { document.querySelector('[data-testid=edit-bot-close]').click(); await new Promise((done) => setTimeout(done, 80)); document.querySelector('[data-testid=discard-changes]')?.click(); })()",
  );
  await waitFor(cdp, sessionId, "!document.querySelector('[data-testid=edit-bot-dialog]')");
  await evaluate(cdp, sessionId, "document.querySelector('[data-testid=menu]').click()");
  await waitFor(
    cdp,
    sessionId,
    "document.querySelector('[data-testid=sidebar]').classList.contains('open')",
  );
  await evaluate(cdp, sessionId, "document.querySelector('[data-testid=bot-pesquisa]').click()");
  await waitFor(
    cdp,
    sessionId,
    "document.querySelector('[data-testid=bot-pesquisa]').classList.contains('selected')",
  );
  await openPanel(cdp, sessionId, "bot");
  await waitFor(cdp, sessionId, "!!document.querySelector('[data-testid=delete-bot]')");
  await evaluate(cdp, sessionId, "document.querySelector('[data-testid=delete-bot]').click()");
  await waitFor(
    cdp,
    sessionId,
    "!!document.querySelector('[data-testid=confirm-delete-bot]') && !document.querySelector('[data-testid=slash-list]')",
  );
  await shot(cdp, sessionId, new URL("../docs/screenshots/mobile-delete-bot.png", import.meta.url));
  await evaluate(
    cdp,
    sessionId,
    "(async () => { document.querySelector('[data-testid=edit-bot-close]').click(); await new Promise((done) => setTimeout(done, 80)); document.querySelector('[data-testid=discard-changes]')?.click(); })()",
  );
  await waitFor(cdp, sessionId, "!document.querySelector('[data-testid=edit-bot-dialog]')");
  await cdp.send(
    "Emulation.setDeviceMetricsOverride",
    { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false },
    sessionId,
  );
  await delay(250);
  await evaluate(cdp, sessionId, "document.querySelector('[data-testid=bot-default]').click()");
  await waitFor(
    cdp,
    sessionId,
    "document.querySelector('[data-testid=bot-default]').classList.contains('selected')",
  );
  await openPanel(cdp, sessionId, "tasks");
  await waitFor(cdp, sessionId, "!!document.querySelector('[data-testid=cron-more-job-briefing]')");
  await evaluate(
    cdp,
    sessionId,
    "document.querySelector('[data-testid=cron-more-job-briefing]').click()",
  );
  await waitFor(cdp, sessionId, "!!document.querySelector('[data-testid=cron-edit-job-briefing]')");
  await evaluate(
    cdp,
    sessionId,
    "document.querySelector('[data-testid=cron-edit-job-briefing]').click()",
  );
  await waitFor(
    cdp,
    sessionId,
    "!!document.querySelector('[data-testid=cron-form]') && document.querySelector('[data-testid=cron-prompt]').value.includes('Summarize') && !!document.querySelector('[data-testid=cron-deliver] option[value=origin]')",
  );
  await shot(cdp, sessionId, new URL("../docs/screenshots/desktop-cron.png", import.meta.url));
  await evaluate(cdp, sessionId, "document.querySelector('[data-testid=cron-cancel]').click()");
  await waitFor(cdp, sessionId, "!document.querySelector('[data-testid=cron-form]')");
  await closePanel(cdp, sessionId);
  await evaluate(
    cdp,
    sessionId,
    `(() => {
      const box = document.querySelector('[data-testid=composer]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
      setter.call(box, '');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    })()`,
  );
  await evaluate(cdp, sessionId, "document.querySelector('[aria-label=\"Settings\"]').click()");
  await waitFor(cdp, sessionId, "!!document.querySelector('[data-testid=settings-open-general]')");
  await evaluate(
    cdp,
    sessionId,
    "document.querySelector('[data-testid=settings-open-general]').click()",
  );
  await waitFor(cdp, sessionId, "document.body.innerText.includes('Language')");
  await evaluate(
    cdp,
    sessionId,
    "(() => { const select = document.querySelector('[data-testid=settings-language]'); select.value = 'pt-BR'; select.dispatchEvent(new Event('change', { bubbles: true })); })()",
  );
  await waitFor(
    cdp,
    sessionId,
    "document.body.innerText.includes('Idioma') && document.documentElement.lang === 'pt-BR'",
  );
  await closeSettings(cdp, sessionId);
  await shot(cdp, sessionId, new URL("../docs/screenshots/desktop-pt-chat.png", import.meta.url));
  await openPanel(cdp, sessionId, "bot");
  await waitFor(
    cdp,
    sessionId,
    "document.body.innerText.includes('Editar bot') && document.body.innerText.includes('Zona de perigo') && !document.querySelector('[data-testid=slash-list]')",
  );
  await shot(cdp, sessionId, new URL("../docs/screenshots/desktop-pt-edit.png", import.meta.url));
  await evaluate(cdp, sessionId, "document.documentElement.dataset.theme = 'dark'");
  await waitFor(
    cdp,
    sessionId,
    `getComputedStyle(document.querySelector('.chat')).backgroundColor === ${tokenBackground("--bg")}
      && document.documentElement.dataset.theme === 'dark'`,
  );
  await shot(cdp, sessionId, new URL("../docs/screenshots/desktop-dark-edit.png", import.meta.url));
  await evaluate(cdp, sessionId, "document.querySelector('[data-testid=edit-bot-close]').click()");
  await waitFor(cdp, sessionId, "!document.querySelector('[data-testid=edit-bot-dialog]')");
  await shot(cdp, sessionId, new URL("../docs/screenshots/desktop-dark.png", import.meta.url));
  await evaluate(cdp, sessionId, "delete document.documentElement.dataset.theme");
  await evaluate(
    cdp,
    sessionId,
    "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }))",
  );
  await waitFor(
    cdp,
    sessionId,
    "!!document.querySelector('[data-testid=quick-switcher]') && !!document.querySelector('[data-testid=switch-bot-default]')",
  );
  await shot(
    cdp,
    sessionId,
    new URL("../docs/screenshots/desktop-pt-switcher.png", import.meta.url),
  );
  await evaluate(
    cdp,
    sessionId,
    "document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))",
  );
  await waitFor(cdp, sessionId, "!document.querySelector('[data-testid=quick-switcher]')");
  await evaluate(cdp, sessionId, "document.querySelector('[data-testid=find-open]').click()");
  await waitFor(cdp, sessionId, "!!document.querySelector('[data-testid=find-input]')");
  await evaluate(
    cdp,
    sessionId,
    "(() => { const input = document.querySelector('[data-testid=find-input]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'NEEDS'); input.dispatchEvent(new Event('input', { bubbles: true })); })()",
  );
  await waitFor(
    cdp,
    sessionId,
    "/\\d+\\/\\d+/.test(document.querySelector('[data-testid=find-count]').textContent) && !!document.querySelector('.search-current')",
  );
  await shot(cdp, sessionId, new URL("../docs/screenshots/desktop-pt-find.png", import.meta.url));
  await evaluate(cdp, sessionId, "document.querySelector('[data-testid=find-close]').click()");
  await openPanel(cdp, sessionId, "files");
  await waitFor(cdp, sessionId, "!!document.querySelector('[data-testid=files-sheet]')");
  await shot(cdp, sessionId, new URL("../docs/screenshots/desktop-pt-files.png", import.meta.url));
  await closePanel(cdp, sessionId);
  await openPanel(cdp, sessionId, "history");
  // The list starts short. The rest is behind its "Show more" button.
  await waitFor(cdp, sessionId, "!!document.querySelector('[data-testid=history-more]')");
  await evaluate(cdp, sessionId, "document.querySelector('[data-testid=history-more]').click()");
  await waitFor(
    cdp,
    sessionId,
    "!!document.querySelector('[data-testid=session-s-comparativo] button')",
  );
  await evaluate(
    cdp,
    sessionId,
    "document.querySelector('[data-testid=session-s-comparativo] button').click()",
  );
  await waitFor(
    cdp,
    sessionId,
    "document.body.innerText.includes('Comparativo de notebooks') || document.body.innerText.includes('Atlas has the best battery')",
  );
  await closePanel(cdp, sessionId);
  await evaluate(
    cdp,
    sessionId,
    "document.querySelector('[data-testid=inline-preview] button').click()",
  );
  await waitFor(
    cdp,
    sessionId,
    "!!document.querySelector('[data-testid=document-panel]') && document.querySelector('[data-testid=document-title]').textContent.includes('Comparativo')",
  );
  await delay(600);
  const panelDesktop = new URL("../docs/screenshots/document-panel/desktop.png", import.meta.url);
  await shot(cdp, sessionId, panelDesktop);
  await cdp.send(
    "Emulation.setDeviceMetricsOverride",
    { width: 390, height: 844, deviceScaleFactor: 2, mobile: true },
    sessionId,
  );
  await delay(300);
  await waitFor(
    cdp,
    sessionId,
    "getComputedStyle(document.querySelector('.document-dock')).display === 'none'",
  );
  const panelPhone = new URL("../docs/screenshots/document-panel/phone.png", import.meta.url);
  await shot(cdp, sessionId, panelPhone);
  cdp.close();
  console.log("screenshots written to docs/screenshots/");
} catch (error) {
  if (!error?.shotsDone) {
    failed = true;
    console.error(error);
  }
} finally {
  await stop([chrome, vite, mock]);
  await rm(chromeProfile, { recursive: true, force: true }).catch(() => {});
  process.exit(failed ? 1 : 0);
}
