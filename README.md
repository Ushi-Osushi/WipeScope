# WipeScope — ワイプ原因リプレイ

**▶ WipeScope を開く: https://ushi-osushi.github.io/WipeScope/**

（PC の Chrome / Edge 推奨。スマホでも閲覧できます。インストール不要）

FF14 の ACT（Advanced Combat Tracker）のログから、ワイプ（全滅）の原因を自動で判定し、
全員の立ち位置・被弾・範囲攻撃を上から見たアニメーションで再生するツールです。
固定メンバーと **共有用URL** でリプレイを共有しながら攻略できます。

判定するもの:
- **ギミックミス**（避けるべき技に被弾、頭割り人数不足、1人で受ける技を複数人で受けた、二重被弾、壁ノックバック…）
- **ヒール不足**（全体攻撃の直前に HP が減っていた）
- **軽減不足**（HP 満タンでも耐えられなかった／普段より被ダメが多い）
- **DPS 不足（時間切れ）**（技の名前ではなく、ダメージ量・全員への命中・毎回同じタイミングかなどの根拠から判定。ボスの残り HP と、あと何秒分の火力が足りなかったかも表示）

> 判定データがあるコンテンツ: 絶もう一つの未来（Futures Rewritten Ultimate）
> その他のコンテンツでも、リプレイと汎用の判定（死亡レポート・全体攻撃・時間切れ）は動きます。

## 使い方

### ACT と直接つなぐ（おすすめ・プレイ中のリアルタイム表示）
1. ACT の「Plugins」タブ →「OverlayPlugin WSServer」で「Start」を押す（初回だけ。以後は ACT 起動時に自動で開始する設定にしておくと楽です）
2. ページを開いて、左上の「ログ」→「ACT に接続」を押す
3. 初回はブラウザが「ローカル ネットワーク上のデバイスへのアクセス」を確認するので「許可」を選ぶ
4. そのままプレイ。ワイプするたびにトライが積み上がり、原因の 10 秒前から自動で再生されます

- ログの行を ACT から直接受け取るので、ログファイルの更新を待ちません
- 接続したままページを閉じると、次に開いたときに自動で再接続します
- 接続先は「ログ」→「接続先」で変えられます（通常は `ws://127.0.0.1:10501/ws`）
- 接続より前の戦闘は表示されません。過去のトライは下の「ファイルを開く」で読み込んでください

### ログフォルダを監視する（PC の Chrome / Edge）
Windows では、ACT が書き込み中のログファイルの更新がブラウザから見えないことがあります。表示されないときは「ACT と直接つなぐ」を使ってください。
1. ページを開いて、左上の「ログ」→「フォルダを選んで監視」を押す
2. `%APPDATA%\Advanced Combat Tracker\FFXIVLogs` を選ぶ
3. そのままプレイ。ワイプするたびにトライが積み上がり、原因の 10 秒前から自動で再生されます

- 標準では、監視を始めた後のワイプだけを表示します。今のログファイルに入っている過去のトライも見たいときは「ログ」→「監視を始める前のトライも表示する」をオンにしてください（監視中の戦闘は、途中から始めても取りこぼしません）
- 監視するログファイルは「ログ」メニューのリストで切り替えられます。過去のファイルを選ぶと、その日のトライが全部表示されます
- 「ACT が新しいログを作ったら自動で切り替える」がオンなら、新しいログファイルに自動で乗り換えます

次回からは「ログ」→「前回のフォルダ（…）を監視」を押すだけで再開できます。
アドレスバーの「インストール」から、アプリとして単独のウィンドウで使えます。

### スマホで見る
ライブ共有の URL や公開ページはスマホでも開けます（縦画面では「判定・詳細」「トライ一覧」をタブで切り替え）。
ACT への接続とフォルダ監視は PC のみ対応です。

### 固定メンバーと一緒に見る（ライブ共有・サーバー不要）
1. ログを監視している人が「共有」→「ライブ共有を始める」
2. 表示された URL を固定メンバーに送る
3. URL を開いた全員に、トライがホストのブラウザから直接届きます。新しいワイプも数秒で全員に届きます
4. 開いた人はそれぞれ自由にトライを選んで見返せます。新しいワイプが届いても見ている画面は切り替わらず、通知をクリックすると表示します
5. 反省会などで全員の画面をそろえたいときは、再生バーの「ホストの画面に合わせる」にチェックを入れると、ホストが見ている場面・再生位置に追従します（自分で操作すると外れます）

- 共有は、ホストがページ（またはアプリ）を開いている間だけ有効です。受け取ったトライは、切断後もそのまま見られます。
- 共有の設定で「名前を伏せて共有」を選ぶと、名前はジョブ名（例：学者）で送られます。同じジョブが2人いるときだけ「学者1」「学者2」のように番号が付きます。
- 接続の仲介には PeerJS の公開サーバーを使います（トライのデータそのものは、ブラウザ同士で直接やり取りされます）。
  一部の回線（厳しいファイアウォールなど）ではつながらないことがあります。

### いつでも開ける共有URL（共有サーバーを用意した場合）
共有サーバー（下の「公開・デプロイ手順」）を用意すると、「共有」の動きが次のように変わります。

- トライがサーバーに保存され、共有 URL は **いつでも開けます**（ホストがいなくても後から見返せます）
- 「前回の共有に追加する」を使えば、**毎回同じ URL** に新しいトライが積み上がります。固定で 1 つの URL をブックマークしておけます
- ホストがページを開いている間は、「ホストの画面に合わせる」で再生位置をそろえることもできます
- 保存期間は無期限です（`worker/wrangler.toml` の `RETENTION_DAYS` で日数を指定すると、更新のない共有を自動で削除します）

### ログファイルを開く
`Network_*.log` をドラッグ＆ドロップ（または「ログ」→「ログファイルを開く」）。過去のログの振り返りに。

### FF Logs のレポートから読み込む
FF Logs に上げたレポートの URL から、トライを読み込んで同じように判定・リプレイできます。

**初回だけ、自分用の FF Logs API クライアントを作ります**（FF Logs の規約上、ツールに開発者の認証情報を埋め込めないため）。
1. [FF Logs の API クライアント管理ページ](https://www.fflogs.com/api/clients/) で「Create Client」
2. 名前は自由。Redirect URL に `https://ushi-osushi.github.io/WipeScope/` を入れ、Public Client（PKCE）にチェック
3. 発行された Client ID を、WipeScope の「ログ」→「FF Logs のレポートから読み込む」→「初回の設定」に貼って保存

あとはレポートの URL を貼って「読み込む」を押すだけです（初回は FF Logs のログイン画面が出ます）。
- `#fight=5` のように戦闘を指定するとその戦闘だけ、`#fight=last` で最後の戦闘、指定なしでレポート内のボス戦をすべて読み込みます
- 自分が見られるレポート（公開レポートと、自分のアカウントの非公開レポート）だけ読めます
- FF Logs から読み込んだトライは、[FF Logs API 利用規約](https://articles.fflogs.com/help/rpg-logs-api-terms-of-service) に配慮して **共有（ライブ共有・保存される共有）には載りません**。保存もせず、ページを閉じると消えます

### OverlayPlugin のオーバーレイとして使う
OverlayPlugin で新しいオーバーレイ（カスタム）を作り、URL にこのページの URL を入れると、
ACT から直接ログを受け取ってワイプのたびに表示します。

## プライバシー
ログの解析はブラウザの中だけで行われます。外部に送られるのは「共有」を使ったときの解析済みトライのデータだけです（ライブ共有ではブラウザ同士で直接送ります）。

## 注意
- ACT などの外部ツールの使用は、FF14 の利用規約では認められていません。自己責任で利用し、ゲーム内では言及しないでください。
- 判定はログからの自動推定です。範囲攻撃の形はゲームデータからの推定で、実際と異なる場合があります。

---

## 公開・デプロイ手順

### 1.（任意）共有サーバー（Cloudflare Workers + D1、無料枠・クレジットカード不要）
ライブ共有だけなら不要です。共有 URL をいつでも開けるようにするには必要です。
Node.js 18 以上が必要です。

```
cd worker
npm install
npx wrangler login                      # ブラウザで Cloudflare にログイン
npx wrangler d1 create wipescope        # 表示された database_id を wrangler.toml に書く
npm run db:init                         # テーブルを作成
npm run deploy                          # https://wipescope-api.<あなたのサブドメイン>.workers.dev が表示される
```

`wrangler.toml` の `ALLOWED_ORIGINS` には、ページを公開する URL（例: `https://ushi-osushi.github.io`）を入れてください。

### 2. ページ（GitHub Pages）
1. `data/config.json` の `apiBase` に、上で表示された Worker の URL を書く
2. `python3 tools/build.py` で `docs/index.html` を作り直す
3. GitHub の Settings → Pages → Branch: `main` / フォルダ: `/docs` を選んで保存

https://ushi-osushi.github.io/WipeScope/ で公開されます。

## 開発

```
src/core.js          ログのパーサーと判定ロジック（ブラウザ / Node 共通）
src/viewer.html      画面（ビルドで core.js・style.css・判定データ・API の URL を埋め込む）
src/style.css        デザイン
data/fru.json        コンテンツ別データ（範囲の形・失敗技・時間切れ技）
                     ※ フィールドの形は tools/build.py の arenas（ゾーンID／ゾーン名）で指定。未登録のコンテンツは、トライ中の立ち位置から円形・四角形と大きさを自動で推定
data/config.json     共有サーバーの URL
tools/build.py       docs/index.html を生成
worker/              共有サーバー（Cloudflare Worker）
test/analyze_log.js  Node でログを判定して結果を表示: node test/analyze_log.js Network_xxx.log
```

ローカルで通しの確認をするとき:
```
cd worker && npm run db:init:local && npm run dev          # http://localhost:8787
python3 tools/build.py --api http://localhost:8787 --out docs/index.html
python3 -m http.server 8765 -d docs                       # http://localhost:8765
```

## クレジット
- 失敗技・回避可能技・時間切れ技の分類: [cactbot](https://github.com/OverlayPlugin/cactbot)（Apache License 2.0）の oopsyraidsy / timeline データを参考
- 範囲の形: [xivapi/ffxiv-datamining](https://github.com/xivapi/ffxiv-datamining) のゲームデータ（全コンテンツの敵の技。`tools/gen_shapes.py` で `data/shapes.json` を生成）、日本語名（`tools/gen_names.py` で `data/names.json` を生成。ACT の言語設定が日本語以外のログや FF Logs から読み込んだトライを日本語で表示）
- ライブ共有: [PeerJS](https://peerjs.com)（MIT License、docs/vendor に同梱）
- FF Logs のデータ: [FF Logs](https://www.fflogs.com) API v2（各利用者が自分の API クライアントで取得）
- フォント: Cinzel / Noto Sans JP / Noto Serif JP（SIL Open Font License, Google Fonts）
- FINAL FANTASY XIV © SQUARE ENIX CO., LTD. All Rights Reserved. 本ツールはスクウェア・エニックスとは関係のない非公式ツールです。公式の画像・アイコン・ロゴは使用していません。
