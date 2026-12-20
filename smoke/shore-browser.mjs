import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import test from "node:test";
import { chromium } from "playwright";

async function openBeach(t) {
  const files = new Map();
  for (const path of [
    "index.html",
    "style.css",
    "src/main.js",
    "src/quality.js",
    "src/scene.js",
  ]) {
    files.set("/" + path, readFileSync(new URL("../" + path, import.meta.url)));
  }
  const server = createServer((req, res) => {
    const { pathname } = new URL(req.url, "http://localhost");
    if (!files.has(pathname)) return res.writeHead(404).end();
    const type = pathname.endsWith(".js")
      ? "javascript"
      : pathname.split(".").at(-1);
    res.setHeader("Content-Type", "text/" + type);
    res.end(files.get(pathname));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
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
  const page = await browser.newPage({
    baseURL: "http://127.0.0.1:" + server.address().port,
    viewport: { width: 320, height: 296 },
    hasTouch: true,
  });
  page.setDefaultTimeout(15_000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  t.after(() => assert.deepEqual(errors, []));
  return page;
}

test(
  "WebGPU shore renders, freezes, accepts input and reports live quality",
  { timeout: 60_000 },
  async (t) => {
    const page = await openBeach(t);
    async function visit(query) {
      await page.goto("/index.html" + query);
      await page.waitForFunction(() => window.beachReady);
    }
    // Compare only the beach, leaving both control strips outside the crop.
    const frame = () =>
      page.screenshot({ clip: { x: 0, y: 100, width: 320, height: 96 } });
    const paint = () =>
      page.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      );

    await visit("?t=12&seed=1");
    const opening = await frame();
    const distinctColors = await page.evaluate(async (png) => {
      const image = await createImageBitmap(
        new Blob([Uint8Array.fromBase64(png)], { type: "image/png" }),
      );
      const context = new OffscreenCanvas(image.width, image.height).getContext(
        "2d",
      );
      context.drawImage(image, 0, 0);
      const pixels = context.getImageData(0, 0, image.width, image.height);
      return new Set(new Uint32Array(pixels.data.buffer)).size;
    }, opening.toString("base64"));
    assert.ok(distinctColors > 1000, "expected a detailed scene");
    await visit("?t=12&seed=2");
    assert.ok(
      !opening.equals(await frame()),
      "changing the seed should change the shore",
    );
    await visit("?t=12&seed=1");
    assert.ok(
      opening.equals(await frame()),
      "the same URL should restore the same pixels",
    );

    // Reveal the controls before comparing two views at the same height.
    await page.keyboard.press("Shift");
    const standing = await frame();
    const crouch = page.locator("#crouch");
    await page.keyboard.press("c");
    assert.equal(await crouch.getAttribute("aria-pressed"), "true");
    await paint();
    assert.ok(!standing.equals(await frame()), "lowered viewpoint");
    await crouch.tap();
    assert.equal(await crouch.getAttribute("aria-pressed"), "false");
    await paint();
    assert.ok(standing.equals(await frame()), "return to eye height");

    await page.mouse.move(160, 120);
    await page.mouse.down();
    await page.mouse.move(130, 120);
    await page.mouse.up();
    await paint();
    const turned = await frame();
    assert.ok(!standing.equals(turned), "mouse drag should turn the camera");
    await page.keyboard.down("w");
    await paint();
    await page.keyboard.up("w");
    await paint();
    const walked = await frame();
    assert.ok(!turned.equals(walked), "W should advance along the shore");

    // Playwright's touchscreen.tap cannot hold a button or drag.
    const session = await page.context().newCDPSession(page);
    const touch = (type, ...touchPoints) =>
      session.send("Input.dispatchTouchEvent", { type, touchPoints });
    const button = await page
      .getByRole("button", { name: "Walk back" })
      .boundingBox();
    await touch("touchStart", {
      x: button.x + button.width / 2,
      y: button.y + button.height / 2,
    });
    await paint();
    await touch("touchEnd");
    await paint();
    const back = await frame();
    assert.ok(!walked.equals(back), "holding the touch control should walk");
    await touch("touchStart", { x: 160, y: 120 });
    await touch("touchMove", { x: 200, y: 120 });
    await touch("touchEnd");
    await paint();
    assert.ok(!back.equals(await frame()), "touch drag should turn the camera");

    await visit("");
    const stats = () => page.evaluate(() => window.beachStats);
    const { tier, software, automatic, frameMs, fps } = await stats();
    assert.deepEqual(
      { tier, software, automatic },
      { tier: "low", software: true, automatic: true },
    );
    assert.ok(frameMs > 0);
    assert.equal(fps, 1000 / frameMs);
    assert.match(
      await page.locator("#metrics").innerText(),
      /^\d+ fps · \d+\.\d ms$/,
    );
    const control = page.getByRole("combobox", { name: "Render quality" });
    assert.equal(
      await control.locator("option:checked").innerText(),
      "Auto · Low",
    );
    assert.equal(await control.locator("option:disabled").count(), 2);
    await control.selectOption("low");
    assert.equal((await stats()).automatic, false);
    await control.selectOption("auto");
    assert.equal((await stats()).automatic, true);
    const live = await frame();
    await paint();
    assert.ok(
      !live.equals(await frame()),
      "time should advance on the default page",
    );
  },
);
