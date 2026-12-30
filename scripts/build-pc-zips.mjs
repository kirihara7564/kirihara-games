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
// 10BELOW は Godot Web版が約42MBあり、ZIPを展開してファイルを開くだけでは
// 起動できない（ローカルサーバーが必要）ため、本体はZIPに入れない。
// 代わりにブラウザ版を開く入口（index.html）だけを入れたZIPを作る（下の
// LAUNCHER_GAMES）。展開して開くとオンライン版が起動する（要インターネット）。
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

// 本体をZIPに入れられないゲーム用: ブラウザ版を開く入口だけを入れる。
const LAUNCHER_GAMES = [
  {
    slug: "tenbelow",
    name: "10BELOW",
    url: "https://kirihara-games.kirihara7564.workers.dev/tenbelow/",
    note: "WASD＋マウスで視点操作、Shiftで走る、Eで調べる、Fで点灯です。横長のウィンドウがおすすめです。",
    reason:
      "Godot Web版が約42MBあり、ZIPを展開してファイルを開くだけでは起動できないため、" +
      "このZIPにはブラウザ版を開く入口（index.html）だけを入れています。" +
      "index.html を開くとオンライン版が起動します（インターネット接続が必要です）。",
  },
];

mkdirSync(join(publicDir, "downloads"), { recursive: true });
mkdirSync(join(root, "assets-src", "downloads"), { recursive: true });

function writePcZip(slug, entries) {
  const zip = makeZip(entries);
  writeFileSync(join(publicDir, "downloads", `${slug}-pc.zip`), zip);
  writeFileSync(
    join(root, "assets-src", "downloads", `${slug}-pc.zip.b64`),
    zip.toString("base64") + "\n"
  );
  console.log(`${slug}-pc.zip  ${zip.length} bytes  (${fmtSize(zip.length)})  files=${entries.length}`);
}

function readmeText(game, folder, extraLines) {
  return [
    `${game.name}（PC版）`,
    "",
    "遊び方:",
    "1. このZIPを展開します（右クリック→「すべて展開」など）。",
    `2. 展開したフォルダ「${folder}」の中の index.html をダブルクリックして、ブラウザで開きます。`,
    "3. そのまま遊べます。インストールは不要です。",
    "",
    game.note,
    ...(extraLines ? ["", ...extraLines] : []),
    "",
    "・Chrome / Edge などのブラウザがおすすめです。",
    "・セーブデータはブラウザに保存されます。ブラウザのデータを消すと消えます。",
    "・フォルダの中身は移動・削除しないでください（index.html と同じ場所のファイルが必要です）。",
    "",
    "桐原ゲームストア: https://kirihara-games.kirihara7564.workers.dev/",
    "",
  ].join("\r\n");
}

for (const game of GAMES) {
  const srcDir = join(publicDir, game.slug);
  if (!existsSync(join(srcDir, "index.html"))) {
    console.error(`skip ${game.slug}: public/${game.slug}/index.html がありません`);
    continue;
  }
  const folder = `${game.slug}-pc`;
  const entries = [{ name: `${folder}/README.txt`, data: Buffer.from(readmeText(game, folder), "utf8") }];
  for (const file of walk(srcDir).sort()) {
    const rel = relative(srcDir, file).split(sep).join("/");
    entries.push({ name: `${folder}/${rel}`, data: readFileSync(file) });
  }
  writePcZip(game.slug, entries);
}

for (const game of LAUNCHER_GAMES) {
  const folder = `${game.slug}-pc`;
  const launcher = [
    "<!doctype html>",
    '<html lang="ja">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<meta http-equiv="refresh" content="1; url=${game.url}">`,
    `<title>${game.name}（PC版）</title>`,
    "<style>",
    "body{margin:0;min-height:100vh;display:grid;place-items:center;background:#101418;color:#e8edf2;",
    'font-family:"Hiragino Kaku Gothic ProN","Noto Sans JP",sans-serif;text-align:center;padding:24px;box-sizing:border-box}',
    "h1{font-size:28px;letter-spacing:.08em;margin:0 0 12px}",
    "p{color:#aeb9c4;line-height:1.8;margin:0 0 24px}",
    "a{display:inline-block;background:#0b57d0;color:#fff;text-decoration:none;font-weight:700;",
    "padding:14px 32px;border-radius:999px}",
    "</style>",
    "</head>",
    "<body>",
    "<main>",
    `<h1>${game.name}</h1>`,
    "<p>ブラウザ版を開いています。自動で開かない場合は、下のボタンを押してください。<br>インターネット接続が必要です。</p>",
    `<a href="${game.url}">ブラウザ版を開く</a>`,
    "</main>",
    `<script>location.replace(${JSON.stringify(game.url)});</script>`,
    "</body>",
    "</html>",
    "",
  ].join("\n");
  writePcZip(game.slug, [
    { name: `${folder}/README.txt`, data: Buffer.from(readmeText(game, folder, [game.reason]), "utf8") },
    { name: `${folder}/index.html`, data: Buffer.from(launcher, "utf8") },
  ]);
}
