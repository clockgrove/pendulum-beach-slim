import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

export const sceneFiles = new Map(
  [
    "/index.html",
    "/style.css",
    "/src/beach-audio.js",
    "/src/debris.js",
    "/src/main.js",
    "/src/quality.js",
    "/src/rocks.js",
    "/src/scene.js",
    "/src/sound-field.js",
    "/src/spray.js",
    "/src/swash.js",
    "/src/terrain.js",
  ].map((path) => [path, fileURLToPath(new URL(".." + path, import.meta.url))]),
);

export async function openScenePage(t, viewport) {
  const page = await openWebGPUPage(t, {
    baseURL: "http://127.0.0.1",
    viewport,
  });
  await page.route("**/*", (route) => {
    const { pathname } = new URL(route.request().url());
    const path = sceneFiles.get(pathname);
    return path ? route.fulfill({ path }) : route.abort();
  });
  return page;
}

export async function openWebGPUPage(t, options) {
  const browser = await chromium.launch({
    args: [
      "--enable-unsafe-webgpu",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
      "--enable-features=Vulkan",
      "--use-vulkan=swiftshader",
      "--disable-vulkan-surface",
    ],
  });
  t.after(() => browser.close());
  const page = await browser.newPage(options);
  page.setDefaultTimeout(15_000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  t.after(() => assert.deepEqual(errors, []));
  return page;
}
