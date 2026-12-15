# スキー場の雪情報（GitHub Actions + GitHub Pages版）

8スキー場（栂池高原・白樺高原国際・小海・菅平高原・ブランシュたかやま・
オグナほたか・檜枝岐温泉・だいくら）の雪情報を毎朝自動更新して公開する静的ページ。
更新は GitHub Actions の定期実行が行うため、公開のたびの承認は不要。

## 構成

- `index.html` / `style.css` / `app.js` — 静的ページ。`data.json` と `pistes.json` を fetch して描画
- `data.json` — 雪データ（Actions が毎朝更新してコミット）
- `resorts.json` — 8場の基本情報（公式URL・tenki.jp URL・座標・標高）
- `overrides.json` — 公式サイト確認分の滑走可コース/稼働リフト/公式発表（手動更新、確認日付き）
- `pistes.json` — OpenStreetMap のコース/リフト形状（静的。空でもページは表示される）
- `scripts/update_data.py` — データ取得（Python標準ライブラリのみ）
- `tools/fetch_pistes.py` — コース形状の取得（任意・一度だけ）
- `.github/workflows/update.yml` — 毎朝07:10 JST頃に取得→コミット→Pagesデプロイ

## データの取得元と計算

- 積雪・滑走可否・過去24時間降雪・7日間降雪予報・営業期間:
  tenki.jp のスキー場ページ（檜枝岐温泉を除く7場）
- 降雪予報（複数モデル中央値）: Open-Meteo の ECMWF / GFS / 気象庁JMA / ICON。
  各モデルについて格子標高からゲレンデ標高（`resorts.json` の `elevM`）へ
  気温を逓減率0.65℃/100mで補正し、降水量×気温に応じた雪水比で降雪量を再計算。
  日別に中央値と最小〜最大（モデルのばらつき）を保存し、幅が大きい日は表示する。
  檜枝岐温泉はこれを主予報とし、他場は tenki.jp を主・中央値を参考併記。
- 公式サイトの見出し抜粋を毎朝取得。滑走可コース/稼働リフトは自動判定が難しいため
  `overrides.json` に確認日付きで手動記録する。
- 取得に失敗した場は前回データを保持し、ページに「取得失敗・前回データ」と時点を表示する。

## セットアップ手順（初回のみ）

1. GitHub で新規リポジトリを作成する（Public。例: `ski-open-forecast`）。
   GitHub Pages は Public リポジトリなら無料プランで使える。
2. このフォルダの中身をリポジトリ直下に push する（`main` ブランチ）。
3. リポジトリの Settings → Pages → Build and deployment の Source を
   「GitHub Actions」にする。
4. Settings → Actions → General → Workflow permissions を
   「Read and write permissions」にする（data.json のコミットに必要）。
5. Actions タブ →「Update snow data and deploy Pages」→ Run workflow で初回実行し、
   `https://<ユーザー名>.github.io/<リポジトリ名>/` が表示されることを確認する。
6. （任意）コース地図を入れる場合は Run workflow で
   `fetch_pistes` にチェックを入れて実行する（Overpass API から形状を取得）。
7. 友人には上記URLを共有する。以後の毎朝更新に承認は不要。

## 注意

- GitHub Actions の schedule は混雑時に数分〜数十分遅れることがある（07:10 JST目安）。
- 60日間リポジトリに活動がないと schedule が自動停止することがあるが、
  毎朝 data.json のコミットが入るため通常は止まらない。
- tenki.jp / 公式サイトのHTML形式が変わると取得が壊れる可能性がある。
  その場合は前回データ表示のままになるので、Actions の実行ログを確認して
  `scripts/update_data.py` のパースを直す。
- 雪情報は参考値。滑走可否の最終判断は各公式サイトで確認すること。
