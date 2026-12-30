// PC版ZIPを public/<slug>/ のお試し版一式から作る。
//
// 出力:
//   public/downloads/<slug>-pc.zip          … 配信される実ファイル（gitignore対象）
//   assets-src/downloads/<slug>-pc.zip.b64  … リポジトリ保管用（ビルド時に
//                                             scripts/decode-assets.mjs が復元する）
//
// ZIPの中身は <slug>-pc/index.html が入口。展開して index.html を
// ブラウザで開けば遊べる形にする（外部ライブラリ不要の最小ZIPライタ）。
//
// 新しいゲームを足すときは GAMES に1件追加して `node scripts/build-pc-zips.mjs`
// を実行し、ストア側 GAMES の pc / pcSize も合わせて更新すること。
// 10BELOW は Godot Web版が約42MBあり、ファイルを開くだけでは起動できない
// （ローカルサーバーが必要）ため、ここには入れていない。PCではブラウザ版へ誘導する。
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync, statSync } from "node:fs";
import { join, dirname, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateRawSync } from "node:zlib";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = join(root, "public");

const GAMES = [
  { slug: "tamasurvivor", name: "タマサバイバー", note: "マウスで矢印の向きを操作してタマを動かします。" },
  { slug: "hanetama", name: "はねタマ", note: "マウスで照準を動かし、クリックで発射します。" },
  { slug: "darkdive", name: "ダークダイブ", note: "横長のウィンドウで遊んでください。宝箱や階段はEキーで調べられます。" },
  { slug: "swingsky", name: "SWING SKY", note: "ワイヤーを引っかけて振り子移動し、ゴールを目指します。" },
  { slug: "yoru", name: "YORU", note: "WASDで運転、Spaceでドリフト、Cで視点切替です。横長のウィンドウがおすすめです。" },
  { slug: "velvetroyal", name: "VELVET ROYAL", note: "CPU対戦はそのまま遊べます。オンライン対戦にはインターネット接続が必要です。横長のウィンドウがおすすめです。" },
  { slug: "waremono", name: "ワレモノ", note: "マウス移動で左右、左クリックでジャンプ、右クリックでスライディングです。" },
];

// --- 最小ZIPライタ（deflate、UTF-8ファイル名フラグ付き） ---
const crcTable = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function makeZip(entries) {
  // entries: [{name, data:Buffer}]。日時は固定して再現性のあるZIPにする。
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, "utf8");
    const crc = crc32(e.data);
    const compressed = deflateRawSync(e.data, { level: 9 });
    const useDeflate = compressed.length < e.data.length;
    const body = useDeflate ? compressed : e.data;
    const method = useDeflate ? 8 : 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0, 10); // time
    local.writeUInt16LE(0x21, 12); // date 1980-01-01
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(e.data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, nameBuf, body);

    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(0x0800, 8);
    cen.writeUInt16LE(method, 10);
    cen.writeUInt16LE(0, 12);
    cen.writeUInt16LE(0x21, 14);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(body.length, 20);
    cen.writeUInt32LE(e.data.length, 24);
    cen.writeUInt16LE(nameBuf.length, 28);
    cen.writeUInt32LE(offset, 42);
    central.push(cen, nameBuf);
    offset += local.length + nameBuf.length + body.length;
  }
  const centralBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, centralBuf, end]);
}

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    return e.isDirectory() ? walk(p) : [p];
  });
}

function fmtSize(bytes) {
  if (bytes < 1024 * 1024) return `約${Math.max(1, Math.round(bytes / 1024))}KB`;
  return `約${(bytes / 1024 / 1024).toFixed(1)}MB`;
}

mkdirSync(join(publicDir, "downloads"), { recursive: true });
mkdirSync(join(root, "assets-src", "downloads"), { recursive: true });

for (const game of GAMES) {
  const srcDir = join(publicDir, game.slug);
  if (!existsSync(join(srcDir, "index.html"))) {
    console.error(`skip ${game.slug}: public/${game.slug}/index.html がありません`);
    continue;
  }
  const folder = `${game.slug}-pc`;
  const readme = [
    `${game.name}（PC版）`,
    "",
    "遊び方:",
    "1. このZIPを展開します（右クリック→「すべて展開」など）。",
    `2. 展開したフォルダ「${folder}」の中の index.html をダブルクリックして、ブラウザで開きます。`,
    "3. そのまま遊べます。インストールは不要です。",
    "",
    game.note,
    "",
    "・Chrome / Edge などのブラウザがおすすめです。",
    "・セーブデータはブラウザに保存されます。ブラウザのデータを消すと消えます。",
    "・フォルダの中身は移動・削除しないでください（index.html と同じ場所のファイルが必要です）。",
    "",
    "桐原ゲームストア: https://kirihara-games.kirihara7564.workers.dev/",
    "",
  ].join("\r\n");
  const entries = [{ name: `${folder}/README.txt`, data: Buffer.from(readme, "utf8") }];
  for (const file of walk(srcDir).sort()) {
    const rel = relative(srcDir, file).split(sep).join("/");
    entries.push({ name: `${folder}/${rel}`, data: readFileSync(file) });
  }
  const zip = makeZip(entries);
  const zipPath = join(publicDir, "downloads", `${game.slug}-pc.zip`);
  writeFileSync(zipPath, zip);
  writeFileSync(
    join(root, "assets-src", "downloads", `${game.slug}-pc.zip.b64`),
    zip.toString("base64") + "\n"
  );
  console.log(`${game.slug}-pc.zip  ${zip.length} bytes  (${fmtSize(zip.length)})  files=${entries.length}`);
}
