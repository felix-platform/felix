# Azure 向け Terraform モジュール

顧客の Azure サブスクリプションに Felix アプリを配置する。Terraform 1.11 以上を使い、呼び出し側で AzureRM 4.x のプロバイダーと state の保存先を設定する。実行例は [felix-sample-app](https://github.com/felix-platform/felix-sample-app) を参照。

## モジュール構成

[基盤の main.tf](main.tf) は環境ごとの名前と設定を決め、リソースグループ、共通の Container Apps 環境、API・Worker・移行ジョブ用のマネージド ID を管理する。基盤から次の6モジュールを呼び出す。

| モジュール | 管理対象 |
| --- | --- |
| [network](modules/network) | VNet、Container Apps と PostgreSQL の委任サブネット |
| [postgresql](modules/postgresql) | PostgreSQL 17、DB、専用のプライベート DNS、バックアップ保持期間、接続情報 |
| [container-registry](modules/container-registry) | ACR と各マネージド ID の `AcrPull` 権限 |
| [key-vault](modules/key-vault) | 実行用と移行用の Vault、DB 接続先、セッション鍵、読み取り権限 |
| [storage](modules/storage) | ストレージアカウント、Azure Files 共有、Container Apps 環境への登録 |
| [monitoring](modules/monitoring) | Log Analytics ワークスペースとログ保持期間 |

## 適用順序

| モジュール | 適用時期 | 管理対象 |
| --- | --- | --- |
| [infra/azure](main.tf) | 初回と基盤変更時 | 上記の共通リソースと6モジュール |
| [modules/container-app-job](modules/container-app-job) | リリースごと | 登録済みバックエンドイメージを使う手動起動の Container Apps Job |
| [modules/container-apps](modules/container-apps) | 移行成功後 | 同じネットワークを共有する Web・API の2コンテナと、非公開の DBOS Worker |

各段階に専用の Terraform state を用意する。基盤の `deployment` 出力を後続の2モジュールに渡す。Job の作成後に CI が起動し、**その実行 ID** の成功を待つ。CI は実行順序とビルドを管理し、イメージの変更は Terraform に任せる。

```hcl
module "azure" {
  source      = "git::https://github.com/felix-platform/felix.git//infra/azure?ref=<commit>"
  name        = "crm"
  environment = "staging"
  vnet_cidr   = "10.40.0.0/16"
}

output "deployment" {
  value = module.azure.deployment
}
```

`<commit>` は基盤、移行ジョブ、アプリの3か所で同じコミットに固定する。`environment` は `staging` または `production`。環境別にネットワーク帯域とサブスクリプションを選択する。リソース名には環境名を付ける。DB バックアップは staging で7日、production で35日保持する。DB とファイル共有には誤削除防止を設定している。サイジング、冗長化、復旧方針、監視通知は運用要件に合わせて設計する。

リージョンの既定値は `japaneast`、PostgreSQL の既定の SKU は `B_Standard_B1ms`。IdP に登録するコールバック URL は `${module.azure.deployment.origin}/auth/callback` を使う。

Worker は既定で有効。Worker を使わないアプリでは、初回構築時に基盤の `module "azure"` で `worker_enabled = false` を指定する。Worker 専用のマネージド ID、ACR と Key Vault の権限、Azure Files 用のストレージは作成されない。アプリ側は `deployment.worker_enabled` を参照する。既存のファイル共有には削除保護があるため、この設定は稼働中の Worker の一時停止には使わない。

## イメージと権限の契約

- 各環境の ACR に `web`、`backend` を登録し、`sha256:` で始まるダイジェストを渡す。Web は 8080 番で配信し、`/auth/*` と `/graphql` を API に中継する。`/auth/me` が未ログインでも HTTP 200 を返すと準備完了になる。
- `backend` の既定コマンドで API が起動する。Worker は同一イメージの `node node_modules/.bin/felix worker` を実行する。出力先は `worker_output_path` にマウントする。Azure Files はアプリ用サブネットから利用する。
- API の Key Vault に `idp-issuer`、`idp-client-id`、`idp-client-secret` を別途設定する。API のセッション鍵は環境ごとに生成する。Worker の読み取り権限は実行用の `database-url` に限定する。
- Job の `DATABASE_URL` は管理用 Vault の `felix_migrator`、`RUNTIME_DATABASE_URL` は `felix_runtime` 用。Job の `command` でアプリ固有のマイグレーション、実行用ログインの作成と権限設定、マスター投入を行う。通常の API と Worker は後者の URL だけを `DATABASE_URL` で受け取る。
- 基盤作成の実行者は固定し、ロール割り当てを作成する権限も用意する。基盤 state は DB パスワード、セッション鍵、ストレージキーを含む。環境別の非公開バックエンドでアクセス制御し、リリース用 ID と分離する。出力の `deployment` に秘密値は含めない。
