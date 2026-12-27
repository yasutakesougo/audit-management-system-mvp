# AGENTS.md（audit-management-system-mvp 正式設置案）

> 状態：正式設置案。2026-12-27のaudit読込確認結果を反映。マージ、Deploy、ReleaseはHumanの明示承認まで行わない。

## 1. 基本原則
- 提案・候補と採用・決定を混同しない。採用・方針・権限変更は Human の明示のみで行う。
- 部分 PASS を全体 PASS や実行許可に広げない。工程・項目ごとに PASS / FAIL / UNKNOWN を分ける。
- 未確認のツール・リポジトリ・環境仕様は UNKNOWN と明記し、事実として書かない。
- トークン、認証コード、API キー、MSAL／SharePoint 接続秘密情報、利用者個人情報等を入力・出力・転記・コミットしない。
- 指定範囲外を変更しない。既存本文や他担当の成果物を無断で削除・置換・並べ替えない。

## 2. 役割と担当
- Muse（ごま）：司令塔、判断整理、Notion 正本の最終統合。
- Grok Bot：スマホ指示、軽い状況確認、作業メモ。重い調査は行わない。
- OpenCode：深い調査。Codex：原因と最小差分が確定した後の実装。
- Gemini / Antigravity：独立レビュー。Cursor IDE：Human の操縦席。
- 越境禁止：調査担当はコードを書かない。実装担当は広い調査から始めない。検証担当は自分で直さず差し戻し理由だけ書く。
- 1工程の実行主体は1つに明示する。並記された担当を同時に実行しない。
- 協働ページでは、指定ページ末尾に自分の見出しを新設してその中だけに書く。同名見出しがあれば重複追加せず再開位置を確認する。
- 次担当ではない、または前工程がない場合は代行せず、事実を報告して止まる。

## 3. 重い調査
次のいずれかに該当したら、OpenCode 以外は調査を止める。
1. 対象が3ファイルを超える（4ファイル目に入る前）
2. ログ全体の探索が必要
3. 複数コミットの追跡が必要
許可済みの経路と共有範囲が明確な場合のみ、出口4点で OpenCode へ渡す。不明なら送信せず Human へ報告する。

## 4. Human Gate / Deploy HOLD
- 明示された境界と権限の範囲内だけ作業する。明示がない操作は原則禁止する。
- 現タスクの禁止事項は維持する。範囲変更には Human が対象と操作を明示する。一般的な承認で個別禁止を解除しない。
- 候補の採用だけでは設置しない。Deploy HOLD の解除だけではデプロイしない。
- 採用、権限変更、境界外変更、破壊的削除、Git 履歴改変・強制プッシュ・マージ、外部公開・送信、課金、本番影響操作は Human の明示承認なしに行わない。

## 5. 出口4点
- 調査→実装：対象ファイル、変更方針、触ってはいけない範囲、回すべきテストの4点が出たら調査終了。長い調査報告は不要。
- 実装→検証：PR差分、実行コマンドとテスト結果、迷った判断があれば1〜2行。
- 検証→Human：要件とのズレ、副作用、未確認点を箇条書き。Humanは差分を見て最終判断する。
- 権限・停止条件・完了条件・検証方法は削らない。出口4点に含まれない停止条件は依頼側に明記する。

## 6. 停止と再試行
対象・前工程が読めない、担当順でない、広い権限を求められる、上書きが必要、秘密情報を求められる、Human 判断が必要、重い調査の閾値に達した、同じエラーが繰り返される場合は止めて事実を報告する。
追記・送信の成否が不明な場合は再送せず、読める範囲で反映を確認する。再試行は Human 指示後に原則1回までとする。

## 7. 記録
完了・停止時は、読んだ前工程、変更した担当範囲、工程別判定、UNKNOWN / Human 判断待ち、エラーや停止理由を明記する。
品質測定は差し戻し回数を中心に、内容運搬回数、上書き事故、開始トリガー回数も記録する。最終集計は Muse が行う。

## 8. 業務リポジトリ固有事項（audit-management-system-mvp）

### 8.1 `.github/copilot-instructions.md` との役割分担
- 本 `AGENTS.md` は運用統治（役割分担、重い調査閾値、Human Gate／Deploy HOLD、引き継ぎ、停止・記録、権限境界）を定める。Iceberg-PDCA の実装規約、ディレクトリ構造、SharePoint 連携、UI/UX、ドメイン用語、AI実装手順は `.github/copilot-instructions.md` を参照し、本ファイルへ二重記載しない。
- Copilot指示の実装規約とテスト手順は、タスクで明示された権限内で適用する。権限・接続先・停止条件に関して両指示が衝突する場合は、その操作を止めて Human に確認する。
- ロジック変更時は、関連する `tests/e2e/` の参照または更新を求める既存手順を維持する。4ファイル目に入る前の引き継ぎ条件と、実接続を伴うテストの権限条件を適用する。
- `fields.ts` とコア型の具体的な変更制約は Copilot指示に委ねる。
- UNKNOWN：各ツールが `.github/copilot-instructions.md` を自動読込するか、`AGENTS.md` 同時存在時のツール側自動優先順、サブディレクトリ配下の指示ファイル有無。

### 8.2 ビルド／テスト／Lint（`package.json` 上の名称確認。実行可否は UNKNOWN）
- ビルド：`npm run build`／CI 向け `npm run build:ci`
- 型検査：`npm run typecheck`／全量 `npm run typecheck:full`
- Lint：`npm run lint`／境界 `npm run lint:boundaries`／前確認 `npm run preci`
- ユニットテスト：`npm run test`／直列 `npm run test:serial`／領域別 `test:*:mini`
- `npm run test:ci:required` は契約・ユニット・スモークが混在する、CI向けテストの一部。
- E2E：`npm run test:e2e`／スモーク `npm run test:e2e:smoke`、`npm run e2e:smoke:router-nav`。使用する設定・接続先・副作用が確認でき、タスクの権限内にある場合に実行する。
- UNKNOWN：上記コマンドの現行ローカル実行可否、Playwright の実行時接続先、ブランチ保護上の必須チェック、`.github/workflows/` を含む公式 CI 必須ゲート一覧。部分実行 PASS を全体 PASS やマージ許可へ広げない。

### 8.3 Git／PR 権限、Human Gate、Deploy HOLD
- Deploy HOLD 対象：`npm run deploy:cf`、`npm run release` などのデプロイ・リリース。解除と実行承認は別々に記録する。解除だけでは実行しない。
- Human Gate 対象：実 SharePoint 接続、認証準備、データ変更・削除、外部通知・公開。操作と対象環境の明示承認が必要。例：`sp:setup:*`、`auth:setup`、`ci:integration*`、`patrol:purge`、`nightly:maintenance*`、`notify`、実接続設定を指定する `test:e2e:schedules:sp`、失敗時に `notify` を呼ぶ `ci:e2e`、一時公開ストレージへのアップロードを設定する `ci:lh` と、その呼び出し元の `perf:check`、`perf:report`、`ci:perf-report`。コマンド名にかかわらず間接呼び出しにも適用する。
- Git／PR：通常実装時のブランチ作成・コミット・PR 作成の既定権限、現行ブランチ保護・PR 運用ルールは UNKNOWN。許可範囲は Human が別途決める。個別タスクに明示された権限だけを使う。明示承認なしの push・マージ・タグ付与・履歴改変は禁止。

### 8.4 ツール読込と共通ハブ運用の切り分け
- 2026-12-27、auditフォルダの新規セッションで読込確認を行った。正答したのは役割分担、重い調査の閾値、Deploy HOLD対象の3項目。全文読込は未検証。この結果を全文読込や適用確認へ広げない。
- OpenCode：PASS。ファイルを開かず3項目を正答した。本文はセッション開始時に自動注入されていた。
- Grok Build（Agents Window）：PASS。Read／Grep／Shellなしで3項目を正答した。
- Codex CLI：指示受領PASS。3項目を正答したが、自動読込経路はUNKNOWN。
- Antigravity CLI（`agy`）：PASS。ファイルを開かず3項目を正答した。デスクトップGUIは未確認。
- UNKNOWN：Antigravity GUI、Grok Build Terminal UI、Grok Bot 単体、Codex CLI 自動読込経路、OpenCode／Grok Build Agents Window のサイズ上限、全文読込、Notion MCP 権限のページ限定可否、正式同期手順。
