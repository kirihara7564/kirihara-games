# kirihara-games（桐原ゲームストア＋ブラウザお試し配信）

桐原が作ったゲームを配る「桐原ゲームストア」と、各ゲームの「ブラウザでお試し」版を
Cloudflare Workers Free の静的アセット配信で公開しているリポジトリ。
2026-12-30に桐原の決定で、サイトもこのリポジトリも完全公開にした。

- ストアURL: https://kirihara-games.kirihara7564.workers.dev/
  （トップURL。検索エンジンに載ってもよい前提でnoindexは付けていない）
- 旧ストアURL: https://kirihara-games.kirihara7564.workers.dev/store-40350add7d293fd2/
  （以前配ったリンクが壊れないよう残してある。内容はトップと同じストア）
- お試し版URL: https://kirihara-games.kirihara7564.workers.dev/<game>/
  （tamasurvivor / hanetama / darkdive / swingsky / yoru / velvetroyal / waremono）
- Cloudflareは Workers Free のみ。有料プラン変更・支払い登録はしない。
- 認証情報・トークンをこのリポジトリに書かない。

## デプロイ（自動）

`main` ブランチへ push すると、Cloudflare Workers Builds が自動で
ビルド＆デプロイする（GitHub連携設定済みの場合）。手動デプロイは不要。

Workers Builds の設定値（Cloudflareダッシュボード → Workers & Pages →
`kirihara-games` → Settings → Builds）:

| 項目 | 値 |
|---|---|
| Repository | `kirihara7564/kirihara-games`（public） |
| Production branch | `main` |
| Build command | `node scripts/decode-assets.mjs` |
| Deploy command | `npx wrangler deploy` |
| Root directory | `/`（リポジトリ直下） |

注意: `wrangler.toml` の `name = "kirihara-games"` とWorker名が一致していないと
ビルドが失敗する。名前は変えないこと。

手動でデプロイしたい場合（Cloudflareにログイン済みの環境で）:
`npm run deploy`（画像復元＋ `wrangler deploy`）。

## フォルダ構成

```
public/                     … そのまま配信される静的ファイル一式
  index.html                … トップURLのストア（ビルド時にストア本体から自動生成。
                              直接編集しないこと）
  store-40350add7d293fd2/   … ストア本体（index.html＋assets/）。編集はこちら
  <game>/index.html         … 各ゲームのお試し版
assets-src/                 … 画像のbase64保管場所（下記参照）
scripts/decode-assets.mjs   … assets-src/*.b64 を public/ へ復元（ビルド時に実行）
scripts/encode-assets.mjs   … public/ の画像を assets-src/ へbase64化
wrangler.toml               … Worker設定（name / assets directory）
```

### 画像の扱い

初回pushがテキスト専用経路だったため、既存の画像（アイコン・画面写真）は
`assets-src/<public内の相対パス>.b64` として保管し、ビルド時に
`scripts/decode-assets.mjs` が `public/` へ復元する。

- gitで直接pushできる環境（Codex等）では、新しい画像はそのまま
  `public/` 配下に置いてpushしてよい（復元スクリプトは既存ファイルを上書きしない）。
- 既存の画像を差し替える場合: 新しい画像を `public/` の同じ場所に置いてpushするか、
  `node scripts/encode-assets.mjs` で `.b64` を更新してpushする。どちらか一方に統一すること
  （両方ある場合は `public/` の実ファイルが優先される）。

## ゲームの追加手順

1. お試し版を置く: `public/<slug>/index.html` を追加する
   （slugは英小文字。例: `public/horror/index.html` → `...workers.dev/horror/`）。
   単一HTMLで完結させるのが既存の流儀。外部ファイルが要る場合は同じフォルダに置く。
2. ストアに載せる: `public/store-40350add7d293fd2/index.html` を編集する。
   （トップURLの `public/index.html` はビルド時にここから自動生成される）
   - `var GAMES = [...]` に1件追加する。項目は既存をコピーして書き換える:
     `id`（短い英字）/ `name` / `genre` / `cats`（カテゴリ配列）/ `short`（一行説明）/
     `size`（APKサイズ表示）/ `orient`（画面向き）/ `apk`（Google DriveのAPKリンク）/
     `trial`（お試し版URL）/ `about`（紹介文）/ `howto`（遊び方の配列）。
   - `var ICONS = {...}` に `id: '<img src="assets/<slug>.png" ...>'` を追加し、
     アイコン画像（192×192 PNG）を `public/store-40350add7d293fd2/assets/<slug>.png` に置く。
   - `var SHOTS = {...}` に画面写真を追加し、実画面の画像（960×540目安 JPG）を
     `assets/<slug>-play.jpg` / `<slug>-title.jpg` などとして置く。
     実際の画面と違う画像は使わないこと。
   - ガイドタブの「ゲーム ○本」の表示も本数に合わせて更新する。
3. APKはGoogle Driveにアップロードし「リンクを知っている全員」共有にして、
   そのリンクを `apk` に書く（APK自体はこのリポジトリに入れない）。
4. `main` へ push する。Workers Builds が自動デプロイするので、
   数分後にストアURL（トップ）とお試し版URLを開いて表示を確認する。

## ゲームの更新手順

1. お試し版: `public/<slug>/` のファイルを新しい版に差し替える。
2. APK: Drive上の同ファイルへ置き換える（リンクは同じまま。ストア側の修正不要）。
3. アイコン・画面写真・説明文・サイズが変わったら、ストア側
   （`assets/` の画像と `index.html` の `GAMES` データ）も合わせて直す。
4. `main` へ push し、公開URLで確認する。

## やらないこと

- ストアの旧パス（`store-40350add7d293fd2/`）を消さない（配布済みリンクが壊れる）。
  トップURLの `public/index.html` を直接編集しない（ビルド時に自動生成で上書きされる）。
- Cloudflareの有料プラン変更・支払い登録をしない（Workers Freeのみ）。
- トークン・パスワード等の認証情報をコミットしない。
- `wrangler.toml` の `name` を変えない（自動デプロイが壊れる）。

- 自動デプロイ確認: 2026-12-30 に Workers Builds 連携の動作確認用コミットを行った。
