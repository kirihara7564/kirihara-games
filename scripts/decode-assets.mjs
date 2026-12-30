// assets-src/ 配下の *.b64 を public/ の対応パスへ復元する。
// 初回pushがテキスト専用経路だったため、画像だけbase64で保管している。
// Codexがgitで画像を直接 public/ に置いた場合はそちらが優先される
// （既にファイルがある場所は上書きしない）。
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = join(root, "assets-src");
const outDir = join(root, "public");

function walk(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    return e.isDirectory() ? walk(p) : [p];
  });
}

let decoded = 0, skipped = 0;
for (const file of walk(srcDir).filter((f) => f.endsWith(".b64"))) {
  const rel = relative(srcDir, file).replace(/\.b64$/, "");
  const dest = join(outDir, rel);
  if (existsSync(dest)) { skipped++; continue; }
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, Buffer.from(readFileSync(file, "utf8").trim(), "base64"));
  decoded++;
}
console.log(`decode-assets: ${decoded} decoded, ${skipped} skipped (already present)`);

// トップURL（public/index.html）はストア本体から自動生成する。
// ストアの編集は public/store-40350add7d293fd2/index.html だけに行うこと
// （トップ版はビルドのたびに上書き生成される。画像パスだけ付け替える）。
const storeHtml = readFileSync(
  join(outDir, "store-40350add7d293fd2", "index.html"), "utf8");
writeFileSync(
  join(outDir, "index.html"),
  storeHtml.split('"assets/').join('"store-40350add7d293fd2/assets/'));
console.log("decode-assets: public/index.html generated from store");
