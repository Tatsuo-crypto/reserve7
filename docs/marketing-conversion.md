# 体験申込と入会の集計

## 基準

- 体験申込は、運営宛てに届いた正規の申込メールで確認する。体験予約・来店・会員の仮登録だけでは増やさない。
- テスト、内部確認、営業、返信、自動お礼は除外する。同じ人の再申込は最初の申込へ集約する。
- 入会は、本人に結び付く開始済みの通常プラン履歴が一度でもあること。移行分、現在退会・休会の人も含む。支払い金額や現在の会員状態では判定しない。
- 体験・未契約・休会・退会・都度・単発カウンセリングのみは通常プランとしない。開始前の通常プランは入会予定として分離する。
- 入会は申込日・申込店舗の人数へ数える。現在の所属店舗が変わっても移動しない。
- 店舗不明の昔のメールは `unknown`。現在の所属店舗から推測しない。全体には必ず含める。
- 率は入会人数÷申込人数。申込0人の場合は未定義（―）で、0%とはしない。

## 共通の元データ

メール由来の受付と本人照合リンクは、既存Macの非公開 `outputs/.local-marketing-private/email-applicants.json` にのみ保存する。会員・予約・契約は変更しない。氏名・メールを本番の新設テーブルへ複製しない。

`src/lib/marketing-conversion.cjs` の `mergeEmailApplicants` と `reconcileEmailApplicants` を共通ルールにする。正規の読み取りで取得したReserve7の会員・プラン履歴と照合し、日別・店舗別・状態別の匿名人数だけを出力する。

本番は `marketing_conversion_snapshots` に匿名集計だけを保存し、`marketing_email_conversion()` がその確認済み集計を返す。

`/api/admin/marketing/conversion` は管理者認証後だけ匿名集計を返す。氏名・メール・会員ID・元メールIDは返さない。集客表の `snapshot.json` の `emailConversion` にも、同じ関数の結果を保存する。

## 毎日の更新

1. 前回の成功した確認日から重なりを持たせてGmailを検索し、新しい正規申込だけを確認する。全ページを確認できないときは確認日を進めない。
2. 新しい受付をMac内の非公開台帳へ追加する。氏名・メールを新設DBへ送らない。個人情報をログや共有HTMLへ書かない。
3. 各行は `applicant_key`（`gmail:`＋最初のメールID）、`applied_on`、`store`、`names`（氏名の配列）、`emails`、`message_ids`。根拠がある場合だけ `source` を付ける。新着に `confirmed_member_ids` を推測で付けない。
4. `mergeEmailApplicants` で重複を除外する。複数の既存人物へつながる競合は停止して確認する。本人が確認したリンクは維持し、姓だけの候補を新たに推測で結び付けない。
5. Reserve7のプラン履歴を読み取り、`reconcileEmailApplicants` で匿名集計を作る。取得できない場合は前回値を維持し、確認日を進めない。アクセスや個人情報の送信が拒否された場合は別経路で回避せず停止し、許可が必要な範囲を報告する。
6. `publish_marketing_email_conversion(p_data)` へ匿名集計だけを保存する。同じJSONを `outputs/.local-marketing-private/email-conversion-metrics.json` に保存し、`node scripts/update-marketing-table.cjs 集客表のsnapshot.json 匿名集計.json` と既存の `refresh-dashboard.py` を実行する。
7. アプリは表示・再表示時と表示中1分ごとに最新の保存済み集計を読む。新しいメール・プラン履歴の反映は日次更新で行う。毎回のAPI表示で履歴を直接再集計しているわけではない。

初期の確認範囲は2023-08-29〜2026-12-25、104申込・65入会。2026年は31申込・12入会。将来の人数は固定値ではなく上記の関数で算出する。
