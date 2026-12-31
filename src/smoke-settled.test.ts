/**
 * @vitest-environment happy-dom
 */
import { expect, it } from "vitest";
import { appSettled } from "./smoke";

it("waits for the app to leave its loading screen", () => {
  expect(appSettled()).toBe(false);
  document.body.innerHTML = '<div id="root"></div>';
  expect(appSettled()).toBe(false);
  document.body.innerHTML = '<div id="root"><main class="boot"></main></div>';
  expect(appSettled()).toBe(false);
  document.body.innerHTML = '<div id="root"><main class="onboarding"></main></div>';
  expect(appSettled()).toBe(true);
});
