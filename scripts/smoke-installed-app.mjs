#!/usr/bin/env node
/**
 * Launch an installed Hermes Bot against the mock gateway and check its report.
 *
 *   node scripts/smoke-installed-app.mjs <path to the app binary>
 *
 * The app runs with HERMES_BOT_SMOKE set, signs in to the mock through the
 * sign-in commands, waits for gateway.ready, checks that the secret is in the
 * system keychain (not the private-file fallback), removes the test
 * connection, writes the report, and exits. See src-tauri/src/smoke.rs.
 *
 * Exit code 0 only when every step in the report passed.
 */

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startMock } from "../mock/gateway.mjs";

const binary = process.argv[2];
if (!binary || !existsSync(binary)) {
  console.error(
    `Usage: node scripts/smoke-installed-app.mjs <app binary>\nNot found: ${binary ?? ""}`,
  );
  process.exit(2);
}

// The app's own watchdog writes a failure report after this many seconds;
// this script gives it a little longer before killing it.
const appTimeout = Number(process.env.HERMES_BOT_SMOKE_TIMEOUT_SECS || 120);
const report = join(mkdtempSync(join(tmpdir(), "hermes-smoke-")), "report.json");
// A fresh sign-in per run: the app has no built-in one, and the mock takes any.
const username = "smoke";
const password = randomBytes(18).toString("base64url");
const mock = await startMock({ host: "127.0.0.1", port: 0, username, password });
console.log(`Mock gateway on ${mock.url}`);

const child = spawn(binary, [], {
  stdio: "inherit",
  env: {
    ...process.env,
    HERMES_BOT_SMOKE: report,
    HERMES_BOT_SMOKE_SERVER: mock.url,
    HERMES_BOT_SMOKE_USERNAME: username,
    HERMES_BOT_SMOKE_PASSWORD: password,
    HERMES_BOT_SMOKE_TIMEOUT_SECS: String(appTimeout),
  },
});

const code = await new Promise((resolve) => {
  const killer = setTimeout(
    () => {
      console.error(`The app did not exit within ${appTimeout + 30}s. Killing it.`);
      child.kill("SIGKILL");
    },
    (appTimeout + 30) * 1000,
  );
  child.on("exit", (exitCode, signal) => {
    clearTimeout(killer);
    resolve(exitCode ?? (signal ? `signal ${signal}` : "unknown"));
  });
  child.on("error", (error) => {
    clearTimeout(killer);
    console.error(`Could not start the app: ${error.message}`);
    resolve("spawn error");
  });
});
await mock.close();

console.log(`App exited with ${code}`);
if (!existsSync(report)) {
  console.error("The app wrote no smoke report.");
  process.exit(1);
}
const result = JSON.parse(readFileSync(report, "utf8"));
for (const step of result.steps ?? []) {
  console.log(`${step.ok ? "PASS" : "FAIL"} ${step.name}: ${step.detail}`);
}
console.log(`Hermes Bot ${result.version} on ${result.os}: ${result.ok ? "passed" : "failed"}`);
process.exit(result.ok && code === 0 ? 0 : 1);
