import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

test("each local reference photograph has one credit and a story role", async () => {
  const directory = new URL("../reference/", import.meta.url);
  const photos = (await readdir(directory)).filter(name => name.endsWith(".jpg"));
  const sources = await readFile(new URL("SOURCES.md", directory), "utf8");
  const files = [];
  for (const row of sources.split("\n").filter(line => line.startsWith("| `"))) {
    const [, file, role, title, author, licence, source] = row.split("|").map(cell => cell.trim());
    assert.ok(role && title && author, file);
    assert.match(licence, /^CC(0 1\.0| BY [23]\.0| BY-SA [34]\.0)$/, file);
    assert.match(source, /^https:\/\/commons\.wikimedia\.org\/wiki\/File:\S+$/, file);
    files.push(file);
  }
  assert.deepEqual(files.sort(), photos.map(name => `\`${name}\``).sort());
});
