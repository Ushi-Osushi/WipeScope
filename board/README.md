# ギミック共有ボード

FF14 の固定パーティ向けに、レイドギミックを説明するためのリアルタイム共有ボードです。
攻略画像の上でプレイヤー駒を動かすと、同じルームの参加者全員の画面にすぐ反映されます。

- 構成：React + TypeScript（Vite）／盤面は SVG／同期と保存は Supabase／公開は Cloudflare Pages
- ログイン不要。ルームURL（推測困難な22文字のID）を知っている人だけが参加できます。
- WipeScope に組み込み済み：WipeScope の「ボード」タブでは、リプレイから取り込んだ盤面をこのボードで編集できます（`?embed=1`、`src/pages/EmbedPage.tsx`）。WipeScope の GitHub Pages 用のビルドは、リポジトリ直下の `tools/build_board.sh` で行います（公開場所 `/WipeScope/board/`）。Cloudflare Pages では従来どおり `npm run build`（公開場所 `/`）で動きます

---

## 1. まずはパソコンで動かしてみる（デモモード）

Supabase を設定しなくても、**同じブラウザのタブ間だけで同期する「デモモード」**で動作を確認できます。

1. [Node.js](https://nodejs.org/ja)（LTS版）をインストール
2. このフォルダでターミナル（Windows は「PowerShell」）を開き、次を実行
   ```
   npm install
   npm run dev
   ```
3. 表示された `http://localhost:5173` をブラウザで開く
4. ルームを作成 → URLをコピー → **同じブラウザの別タブ**に貼り付けると、2画面で同期を確認できます

---

## 2. Supabase を設定する（他のPCと共有するために必要）

### 2-1. プロジェクトを用意
1. https://supabase.com にログインし「New project」を作成（無料プランで可。リージョンは `Tokyo (ap-northeast-1)` がおすすめ）
   - 既存のプロジェクトに追加することもできます（テーブル名 `rooms` `board_objects` と関数名が重複しなければ問題ありません）

### 2-2. データベースとストレージを作る
1. 左メニュー「SQL Editor」→「New query」
2. このフォルダの `supabase/schema.sql` の中身を**全部**貼り付けて「Run」
3. 続けて `supabase/migration_002_object_types.sql` も同じように貼り付けて「Run」（攻撃範囲・フリーハンド・透過度用）
4. 続けて `supabase/migration_003_lock_and_snapshots.sql` も「Run」（ロック・保存機能用）
5. 続けて `supabase/migration_004_admin.sql` も「Run」（管理者画面用）
6. すべて「Success」と出れば完了（何度実行しても大丈夫です）

### 2-2b. 管理者画面を使う場合
1. **管理者パスワードを設定**：SQL Editor で次の1行を実行します（`'...'` の中を自分で決めたパスワードに。8文字以上）。
   ```sql
   select public.gsb_set_admin_password('ここに新しいパスワード');
   ```
   パスワードは暗号化して保存されます。変更するときも同じSQLを実行します（ログイン中の管理者はログアウトされます）。
2. **削除用のサーバー処理（Edge Function）を登録**：左メニュー「Edge Functions」→「Deploy a new function」→「Via Editor」
   - 関数名：`gsb-admin`
   - 中身：このフォルダの `supabase/functions/gsb-admin/index.ts` を全部貼り付け
   - 関数の設定で **「Verify JWT」をオフ**（管理者パスワードのログインで別途確認しているため）
   - 「Deploy」

これで次が作られます。
- テーブル `rooms`（ルーム情報）と `board_objects`（駒など）。ブラウザから直接は読めないよう保護済み
- 読み書き用の関数（`get_room` など）。ルームIDを知っている場合だけ操作可能
- 背景画像用ストレージ `backgrounds`（PNG/JPEG/WebP、5MBまで）

### 2-3. 接続情報を取得する
1. 「Project Settings」→「Data API」の **Project URL**（`https://xxxx.supabase.co`）
2. 「Project Settings」→「API Keys」の **Publishable key**（`sb_publishable_...`）
   - 古い画面では「anon public」キーでも構いません
   - ⚠ **secret / service_role キーは絶対に使わないでください**（公開すると全データを操作されます）

### 2-4. Realtime の確認
「Realtime」→「Settings」で **「Allow public access」がオン**になっていることを確認してください（新規プロジェクトは通常オンです）。オフだと同期できません。

### 2-5. パソコンで試す
1. `.env.example` をコピーして `.env.local` という名前にする
2. 中の2行を 2-3 で取得した値に書き換える
   ```
   VITE_SUPABASE_URL=https://xxxx.supabase.co
   VITE_SUPABASE_ANON_KEY=sb_publishable_xxxx
   ```
3. `npm run dev` を再起動。画面上部の黄色い「デモモード」表示が消えれば Supabase に接続されています

---

## 3. インターネットに公開する（Cloudflare Pages）

1. このフォルダを GitHub にリポジトリとしてアップロード（`.env.local` はアップロードされない設定済み）
2. Cloudflare ダッシュボード →「Workers & Pages」→「Create」→「Pages」→「Connect to Git」でリポジトリを選択
3. ビルド設定
   | 項目 | 値 |
   |---|---|
   | Framework preset | `Vite`（なければ None） |
   | Build command | `npm run build` |
   | Build output directory | `dist` |
4. 「Environment variables」に 2-3 の2つ（`VITE_SUPABASE_URL` と `VITE_SUPABASE_ANON_KEY`）を追加
5. 「Save and Deploy」。発行された `https://xxxx.pages.dev` を固定メンバーに共有します

※ GitHub を使わない場合：`npm run build` で作られた `dist` フォルダを、Pages の「Upload assets」でドラッグ＆ドロップしても公開できます（環境変数は `.env.local` に設定した状態でビルドしてください）。

---

## 4. 使い方

| 操作 | 方法 |
|---|---|
| ルーム作成 | トップでルーム名と表示名を入れて「ルームを作成」。MT・ST・H1・H2・D1〜D4 が初期配置されます |
| 共有 | 画面上部「🔗 URLをコピー」→ Discord などに貼る |
| オブジェクト追加 | 「＋ オブジェクトを追加」。足りない初期駒（MT→ST→H1→H2→D1→D2→D3→D4 の順）が同じ色で追加されます |
| 種類の変更 | オブジェクトを選択 →「種類」で プレイヤー／攻撃範囲／BOSS／フリーハンド |
| 攻撃範囲 | 「形」で 円／ドーナツ／扇／直線。枠の□で拡大縮小、○で回転。**円**は「円の角度」（1〜360°、中心から開く）。円・ドーナツは中心を固定したまま拡大縮小します。**扇**は枠の下辺中央（●）が根元で、上の□で長さ、左右の□で開く角度（1〜180°）を変更。「弧の大きさ」で先端の丸み（100%＝きれいな扇形、0%＝三角形）を調整できます。伸ばしても形はゆがまず、根元も動きません |
| コピー | 選択中のオブジェクトの「📋 コピー」、または Ctrl+D／Ctrl+C → Ctrl+V。少しずらした位置に複製されます（ロックは解除された状態） |
| フリーハンド | 種類をフリーハンドにして盤面をドラッグで描く →「描画が終わったら押してください」で確定。確定後は攻撃範囲と同じく拡大縮小・回転できます |
| 大きさ・透過度 | 全オブジェクト共通。透過度は 0%（不透明）〜100%（透明） |
| 移動 | ドラッグ |
| 削除 | 選択して Delete キー、またはパネルの削除ボタン |
| ロック | 選択中のオブジェクト見出しの右「🔓 ロック」で切り替え。ロック中は選択のみ（移動・編集・削除不可）。全員に反映されます |
| 保存 | 「💾 名前を付けて保存」で背景画像とオブジェクトを保存（同じ名前は上書き、ルームごとに50件まで） |
| 保存データを開く | 「📂 保存一覧」から選択 → 確認後、全員の盤面がその内容に切り替わります。表示中の保存名は画面上部に表示 |
| フィールドマーカー | 右パネルの A〜D・1〜4 |
| 背景画像 | 右パネル「🖼 画像を選択」（PNG/JPEG/WebP・5MBまで） |
| 操作モード | 開いた直後は「🔒 閲覧のみ」（誤操作防止）。編集するときは左メニューで「✋ 移動」に切り替え（自分の画面だけ） |
| メニュー | 左メニュー（操作モード・保存・背景画像・リセット）と右メニュー（追加・選択中のオブジェクト）は、端の ‹ › で開閉できます |
| リセット | 位置のみ（ロック中は動かさない）／初期状態／すべて削除。確認ダイアログあり |
| ルーム名・自分の表示名変更 | 右上 ⚙ |
| 管理者画面 | トップ画面右下「🔑 管理者画面」→ 管理者パスワードでログイン。ルーム一覧・画像一覧（どのルームの背景／保存データで使われているか）を確認し、削除できます。ログインは8時間有効、15分間に10回間違えると一時的にログインできなくなります |

ヒント：拡大縮小で角の□を Shift を押しながらドラッグすると縦横比を維持、回転は Shift で15度刻みになります。

## 5. しくみ（保守する人向け）

```
src/
  lib/types.ts            データ型（BoardObject, Room, 同期メッセージ, Backend インターフェース）
  lib/useRoom.ts          状態管理と同期の中心。「手元に反映 → 他の人へ送信 → 保存」の順
  lib/supabaseBackend.ts  Supabase 実装（RPC で保存、Broadcast で同期、Presence で参加者一覧）
  lib/localBackend.ts     デモモード実装（localStorage + BroadcastChannel）
  components/Board.tsx    SVG 盤面と駒の描画・ドラッグ
  pages/HomePage.tsx      トップ画面
  pages/RoomPage.tsx      ルーム画面（上部バー・右パネル・ダイアログ）
supabase/schema.sql       DB・権限・ストレージの設定
```

- **座標**：すべて盤面に対する相対値（0〜1）で保存。SVG の viewBox で論理サイズを固定し、背景画像の縦横比のまま拡大縮小するので、画面サイズが違っても位置関係が一致します。
- **同期**：ドラッグ中（移動・拡大縮小・回転）は 50ms ごとに変更点だけを Broadcast で送信（受信側は短いアニメーションで補間）。手を離した時点で確定位置を送信・保存します。同時に操作した場合は後から届いた操作が優先されます。
- **保存**：名前・色の変更は 0.4 秒まとめてから保存。保存処理は順番が入れ替わらないよう直列化しています。
- **再接続**：接続が切れると赤い帯を表示し、復帰時にデータベースから最新状態を読み直します。
- **権限の拡張**：操作はすべて `useRoom` を通るため、将来「作成者のみ操作可」などを入れる場合は、`RoomPage` の `readOnly` 判定と SQL 関数にチェックを足す形で対応できます。

## 6. 既知の制限・今後の課題

- ルームの自動削除はありません。古いルームを消したい場合は SQL Editor で `delete from rooms where updated_at < now() - interval '90 days';` を実行してください（駒も一緒に消えます。画像はストレージ画面から削除）。
- 差し替え前の古い背景画像はストレージに残ります。
- フリーハンドの描きかけの線は、確定するまで本人の画面にだけ表示されます。
- Supabase 無料プランの Realtime はメッセージ数に上限があります。8人が同時に大量ドラッグし続けるような使い方では遅延が出る可能性があります（`useRoom.ts` の `MOVE_SEND_INTERVAL` を大きくすると軽くなります）。
- URL を知っていれば誰でも編集できます（仕様どおり）。URL の取り扱いにご注意ください。
