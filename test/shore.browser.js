import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { globSync } from "node:fs";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { once } from "node:events";

// Run inside the browser with the real site in a small, same-origin frame.
async function smoke() {
  const check = (ok, why) => { if (!ok) throw new Error(why); };
  const wait = () => new Promise(requestAnimationFrame);
  const frame = document.createElement("iframe");
  frame.width = 320;
  frame.height = 180;
  document.body.append(frame);
  const win = frame.contentWindow;
  async function open(query) {
    frame.src = "/beach/index.html" + query;
    await new Promise(resolve => frame.onload = resolve);
    while (!win.beachReady) {
      check(!win.document.querySelector("p").textContent.includes("Unable"), "WebGPU initialization");
      await wait();
    }
    const canvas = win.document.querySelector("canvas");
    check(canvas.width === 160 && canvas.height === 90, "software adapter must use half scale");
    return canvas;
  }
  const scratch = document.createElement("canvas");
  scratch.width = 160;
  scratch.height = 90;
  const ctx = scratch.getContext("2d", {willReadFrequently: true});
  function pixels(canvas) {
    return canvas.toDataURL();
  }
  const query = "?t=3&seed=17";
  let canvas = await open(query);
  const original = pixels(canvas);
  const image = new Image();
  image.src = original;
  await image.decode();
  ctx.drawImage(image, 0, 0);
  const rgb = (x,y) => ctx.getImageData(x,y,1,1).data;
  check(rgb(80,10)[2] > 100 && rgb(80,10)[0] > rgb(15,80)[0], "sky over darker sea " + rgb(80,10) + " vs " + rgb(15,80));
  check(rgb(50,19)[0] > 210, "sunlit sky on the left");
  await wait();
  check(pixels(canvas) === original, "frozen scene changed");
  check(pixels(await open("?t=3&seed=18")) !== original, "seed had no effect");
  check(pixels(await open("?t=4&seed=17")) !== original, "time had no effect");
  canvas = await open(query);
  check(pixels(canvas) === original, "reload did not reproduce the scene");
  const height = win.document.querySelector("#height");
  height.click();
  await wait();
  await wait();
  check(height.textContent === "Stand" && pixels(canvas) !== original, "crouch");
  win.dispatchEvent(new KeyboardEvent("keydown", {code:"KeyC"}));
  check(height.textContent === "Crouch", "stand");
  while (pixels(canvas) !== original) await wait();
  async function hold(code) {
    win.dispatchEvent(new KeyboardEvent("keydown", { code }));
    await wait();
    await wait();
    win.dispatchEvent(new KeyboardEvent("keyup", { code }));
  }
  await hold("KeyW");
  const walked = pixels(canvas);
  check(walked !== original, "walk along shore");
  await hold("ArrowRight");
  check(pixels(canvas) !== walked, "look around");
  const live = await open("");
  const first = pixels(live);
  await wait();
  await wait();
  check(pixels(live) !== first, "live water is still");
  const quality = win.document.querySelector("select");
  check(quality.disabled && quality.selectedOptions[0].text === "Auto · Low", "software lock");
  check(/^\d+ fps · \d+\.\d ms$/.test(win.document.querySelector("#timing").textContent), "frame timing");
}

test("WebGPU shore renders live, freezes reproducibly and responds to controls", {timeout: 60000}, async t => {
  const result = Promise.withResolvers();
  const server = createServer(async (req, res) => {
    if (req.url === "/") {
      res.setHeader("content-type", "text/html; charset=utf-8");
      res.end(`<!doctype html><body><script>(${smoke})()
        .then(() => fetch('/result?ok'))
        .catch(e => fetch('/result?' + encodeURIComponent(e.stack)))</script>`);
    } else if (req.url.startsWith("/result?")) {
      res.end();
      result.resolve(decodeURIComponent(req.url.slice(8)));
    } else {
      const file = req.url.split("?")[0].slice("/beach/".length);
      if (!/^(index\.html|src\/[a-z]+\.(css|js))$/.test(file)) {
        res.writeHead(404).end();
        return;
      }
      res.setHeader("content-type", file.endsWith(".js") ? "text/javascript" :
        file.endsWith(".css") ? "text/css" : "text/html");
      try {
        res.end(await readFile(file));
      } catch (error) {
        res.writeHead(404).end();
        result.reject(error);
      }
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const installed = process.env.PLAYWRIGHT_BROWSERS_PATH;
  const shell = installed && globSync(installed + "/chromium_headless_shell-*/**/chrome-headless-shell")[0];
  const profile = await mkdtemp(tmpdir() + "/beach-");

  const browser = spawn(process.env.CHROME_BIN || shell || "google-chrome", [
    "--user-data-dir=" + profile, "--headless", "--no-sandbox", "--enable-unsafe-webgpu", "--enable-unsafe-swiftshader",
    // ANGLE needs its own SwiftShader selection when the runner has no system Vulkan driver.
    "--use-angle=swiftshader", "--use-vulkan=swiftshader", "--enable-features=Vulkan", "--disable-vulkan-surface",
    "--enable-logging=stderr", "http://127.0.0.1:" + server.address().port,
  ], {stdio:["ignore","ignore","pipe"]});
  let log = "";
  browser.stderr.on("data", data => { log = (log + data).slice(-4000); });
  browser.on("error", result.reject);
  browser.on("exit", code => result.reject(new Error("Browser exited " + code + log)));
  t.after(async () => {
    if (browser.kill()) await once(browser, "exit");
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  });
  assert.equal(await result.promise, "ok", log);
});
