# Azure 向け Terraform モジュール

顧客の Azure サブスクリプションに Felix アプリを配置する。Terraform 1.11 以上を使い、呼び出し側で AzureRM 4.x のプロバイダーと state の保存先を設定する。実行例は [felix-sample-app](https://github.com/felix-platform/felix-sample-app) を参照。

## 適用順序

| モジュール | 適用時期 | 管理対象 |
| --- | --- | --- |
| `infra/azure` | 初回と基盤変更時 | 環境別のリソースグループ、VNet、プライベート DNS、PostgreSQL 17、ACR、Container Apps 環境、Log Analytics、Key Vault、Azure Files |
| [migration](migration) | リリースごと | 登録済みバックエンドイメージを使う手動起動の Container Apps Job |
| [apps](apps) | 移行成功後 | 同じネットワークを共有する Web・API の2コンテナと、非公開の DBOS Worker |

各段階に専用の Terraform state を用意する。基盤の `deployment` 出力を後続の2モジュールに渡す。Job の作成後に CI が起動し、**その実行 ID** の成功を待つ。CI は実行順序とビルドを管理し、イメージの変更は Terraform に任せる。

```hcl
module "azure" {
  source      = "git::https://github.com/felix-platform/felix.git//infra/azure?ref=<commit>"
  name        = "crm"
  environment = "staging"
  vnet_cidr   = "10.40.0.0/16"
  location    = "japaneast"
}

output "deployment" {
  value = module.azure.deployment
}
```

`<commit>` を確認済みのコミットに置き換え、3モジュールで揃える。`environment` は `staging` または `production`。環境別にネットワーク帯域とサブスクリプションを選択する。リソース名には環境名を付ける。DB バックアップは staging で7日、production で35日保持する。DB とファイル共有には誤削除防止を設定している。サイジング、冗長化、復旧テスト、監視通知は運用要件に合わせて設計する。

## イメージと権限の契約

- 各環境の ACR に `web`、`backend` を登録し、`sha256:` で始まるダイジェストを渡す。Web は 8080 番で配信し、`/auth/*` と `/graphql` を API に中継する。`/auth/me` が未ログインでも HTTP 200 を返すと準備完了になる。
- `backend` の既定コマンドで API が起動する。Worker は同一イメージの `node node_modules/.bin/felix worker` を実行する。`worker_enabled = false` で省略可能。出力先は `worker_output_path` にマウントする。Azure Files はアプリ用サブネットから利用する。
- API の Key Vault に `idp-issuer`、`idp-client-id`、`idp-client-secret` を別途設定する。API のセッション鍵は環境ごとに生成する。Worker の読み取り権限は実行用の `database-url` に限定する。
- Job の `DATABASE_URL` は管理用 Vault の `felix_migrator`、`RUNTIME_DATABASE_URL` は `felix_runtime` 用。Job の `command` でアプリ固有のマイグレーション、実行用ログインの作成と権限設定、マスター投入を行う。通常の API と Worker は後者の URL だけを `DATABASE_URL` で受け取る。
- 基盤作成の実行者は固定し、ロール割り当てを作成する権限も用意する。基盤 state は DB パスワード、セッション鍵、ストレージキーを含む。環境別の非公開バックエンドでアクセス制御し、リリース用 ID と分離する。出力の `deployment` に秘密値は含めない。

## 検証

```sh
terraform fmt -check -recursive infra/azure
for module in infra/azure infra/azure/migration infra/azure/apps; do
  terraform -chdir="$module" init -backend=false
  terraform -chdir="$module" validate
  terraform -chdir="$module" test
done
```

テストはモックプロバイダーで実行する。リソース作成や Azure の利用料金は発生しない。
