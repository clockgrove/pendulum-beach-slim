import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import test from "node:test";
import { chromium } from "playwright";

async function serve(t) {
  const types = { html: "text/html", js: "text/javascript", css: "text/css", wgsl: "text/plain" };
  const server = createServer(async (request, response) => {
    const { pathname } = new URL(request.url, "http://localhost");
    const file = pathname === "/beach/" ? "index.html" : pathname.match(/^\/beach\/(src\/[\w.-]+)$/)?.[1];
    if (!file) return response.writeHead(404).end();
    let data;
    try {
      data = await readFile(new URL(`../${file}`, import.meta.url));
    } catch (error) {
      if (error.code === "ENOENT") return response.writeHead(404).end();
      return response.writeHead(500).end(error.code);
    }
    response.writeHead(200, { "Content-Type": types[file.split(".").at(-1)] }).end(data);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}/beach/`;
}

test("the smoke server distinguishes missing assets from other read failures", async t => {
  const url = await serve(t);
  const missing = await fetch(`${url}src/missing.wgsl`);
  assert.equal(missing.status, 404);
  const unreadable = await fetch(`${url}src/${"x".repeat(256)}.wgsl`);
  assert.equal(unreadable.status, 500);
  assert.equal(await unreadable.text(), "ENAMETOOLONG");
});

async function open(page, url) {
  await page.goto(url);
  await page.waitForFunction(() => window.beachReady);
  return page.evaluate(() => window.beachStats);
}

function scene(page) {
  // Keep the live metrics and the controls' shadow outside the comparison.
  const { width, height } = page.viewportSize();
  return page.screenshot({ clip: { x: 0, y: 0, width, height: height - 110 } });
}

async function checkLiveView(page, url) {
  const live = await open(page, url);
  assert.equal(live.software, true);
  assert.equal(live.auto, true);
  assert.equal(live.tier, "Low");
  assert.equal(live.camera.heightM, 1.65);
  assert.ok(live.frameMs > 0 && live.fps > 0);
  const canvas = await page.locator("canvas").evaluate(element => ({
    webgpu: element.getContext("webgpu") instanceof GPUCanvasContext,
    width: element.width,
    height: element.height,
  }));
  assert.deepEqual(canvas, { webgpu: true, width: 240, height: 150 });
  assert.equal(await page.getByRole("combobox", { name: "Quality" }).isDisabled(), true);
  const controls = page.getByRole("group", { name: "Beach controls" });
  assert.match(await controls.innerText(), /Auto · Low\s+\d+ fps\s+[\d.]+ ms/);
  const first = await scene(page);
  await page.waitForFunction(time => window.beachStats.time > time + 0.2, live.time);
  assert.ok(!first.equals(await scene(page)), "the water should move on its own");

  await page.mouse.move(140, 110);
  await page.mouse.down();
  await page.mouse.move(170, 90);
  await page.mouse.up();
  await page.waitForFunction(() => window.beachStats.camera.yaw > 0 && window.beachStats.camera.pitch > 0);
  await page.keyboard.down("w");
  await page.waitForFunction(() => window.beachStats.camera.along > 0);
  await page.keyboard.up("w");
  await page.keyboard.press("c");
  await page.waitForFunction(() => window.beachStats.camera.heightM < 0.2);
  await page.getByRole("button", { name: "Stand" }).click();
  await page.waitForFunction(() => window.beachStats.camera.heightM === 1.65);
}

async function checkFrozenView(page, url) {
  await page.setViewportSize({ width: 360, height: 540 });
  const frozen = `${url}?t=3.5&seed=12&tier=high`;
  const still = await open(page, frozen);
  assert.equal(still.tier, "Low");
  assert.equal(still.time, 3.5);
  assert.equal(still.seed, 12);
  const reference = await scene(page);
  await page.waitForFunction(n => window.beachStats.frames > n + 2, still.frames);
  assert.ok(reference.equals(await scene(page)), "the frozen scene should stay still");
  await open(page, `${url}?t=3.5&seed=13&tier=high`);
  assert.ok(!reference.equals(await scene(page)), "a different seed should change the scene");
  await open(page, frozen);
  assert.ok(reference.equals(await scene(page)), "reopening the URL should reproduce the frame");

  await page.getByRole("button", { name: "Walk backward" }).tap();
  await page.waitForFunction(() => window.beachStats.camera.along < 0);
  await page.getByRole("button", { name: "Crouch" }).tap();
  await page.waitForFunction(() => window.beachStats.camera.heightM < 0.2);
  const crouched = await scene(page);
  assert.ok(!reference.equals(crouched), "crouching should change the frozen view");

  const touch = await page.context().newCDPSession(page);
  await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 180, y: 200 }] });
  await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 120, y: 230 }] });
  await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForFunction(() => window.beachStats.camera.yaw < 0 && window.beachStats.camera.pitch < 0);
  assert.equal(await page.evaluate(() => window.beachStats.time), 3.5);
  assert.ok(!crouched.equals(await scene(page)), "a touch drag should change the view");
}

test("WebGPU renders a live beach and reproducible, interactive stills", async t => {
  const url = await serve(t);
  const browser = await chromium.launch({
    args: [
      "--enable-unsafe-webgpu", "--use-angle=swiftshader", "--enable-features=Vulkan",
      "--use-vulkan=swiftshader", "--disable-vulkan-surface",
    ],
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 480, height: 300 }, hasTouch: true });
  page.setDefaultTimeout(20_000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => {
    if (message.type() === "error") errors.push(message.text());
  });
  t.after(() => assert.deepEqual(errors, []));

  await checkLiveView(page, url);
  await checkFrozenView(page, url);
});
