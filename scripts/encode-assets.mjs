// public/ 配下の画像（png/jpg）を assets-src/ へ base64 で書き出す。
// 画像を差し替えたあと、テキスト経路でpushしたいときに使う。
// gitで直接pushできる環境（Codex等）では通常不要。
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pubDir = join(root, "public");
const outDir = join(root, "assets-src");

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    return e.isDirectory() ? walk(p) : [p];
  });
}

let n = 0;
for (const file of walk(pubDir).filter((f) => /\.(png|jpe?g)$/i.test(f))) {
  const dest = join(outDir, relative(pubDir, file) + ".b64");
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, readFileSync(file).toString("base64") + "\n");
  n++;
}
console.log(`encode-assets: ${n} files encoded to assets-src/`);
