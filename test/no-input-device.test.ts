// Guard: the package and the demo never ask for an input device. Any audio comes in through a
// node the host built, or a synthetic beat.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
const banned = new RegExp(["get", "User", "Media"].join("") + "|" + ["media", "Devices"].join(""));

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}

describe("input devices", () => {
  it("are never requested by src/ or demo/", () => {
    const hits = [...files(join(root, "src")), ...files(join(root, "demo"))].filter((f) => banned.test(readFileSync(f, "utf8")));
    expect(hits).toEqual([]);
  });
});
