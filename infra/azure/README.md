# Azure 向け Terraform モジュールと共通デプロイ

顧客の Azure サブスクリプションに Felix アプリを配置する。Terraform 1.11 以上を使い、呼び出し側で AzureRM 4.x のプロバイダーと state の保存先を設定する。実行例は [felix-sample-app](https://github.com/felix-platform/felix-sample-app) を参照。

## モジュール構成

[基盤の main.tf](main.tf) は環境ごとの名前と設定を決め、リソースグループ、共通の Container Apps 環境、API・Worker・移行ジョブ用のマネージド ID を管理する。基盤から次の6モジュールを呼び出す。

| モジュール | 管理対象 |
| --- | --- |
| [network](modules/network) | VNet、Container Apps の委任サブネット、DB 専用サブネット、NSG、送信用 NAT Gateway |
| [postgresql](modules/postgresql) | Ubuntu VM 上の PostgreSQL 17 コンテナ、永続ディスク、プライベート DNS、TLS、日次バックアップ |
| [container-registry](modules/container-registry) | ACR と各マネージド ID の `AcrPull` 権限 |
| [key-vault](modules/key-vault) | 実行用と移行用の Vault、DB 接続先、DB の CA 証明書、セッション鍵、読み取り権限 |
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

`<commit>` は基盤、移行ジョブ、アプリ、ワークフローで同じコミットに固定する。`environment` は `staging` または `production`。環境別にネットワーク帯域とサブスクリプションを選択する。リソース名には環境名を付ける。DB のデータディスクとファイル共有には Terraform の削除保護を設定している。サイジング、冗長化、復旧方針、監視通知は運用要件に合わせて設計する。

リージョンの既定値は `japaneast`、DB 用 VM は `postgres_vm_size = "Standard_B2s"`、データディスクは `postgres_disk_size_gb = 32` が既定値。IdP に登録するコールバック URL は `${module.azure.deployment.origin}/auth/callback` を使う。

Worker は既定で有効。Worker を使わないアプリでは、初回構築時に基盤の `module "azure"` で `worker_enabled = false` を指定する。Worker 専用のマネージド ID、ACR と Key Vault の権限、Azure Files 用のストレージは作成されない。アプリ側は `deployment.worker_enabled` を参照する。既存のファイル共有には削除保護があるため、この設定は稼働中の Worker の一時停止には使わない。

## PostgreSQL コンテナの運用

[PostgreSQL モジュール](modules/postgresql) は環境ごとに Ubuntu 24.04 の VM を1台作る。VM はプライベート IP だけを持ち、外部へのイメージ取得と OS パッケージの取得には NAT Gateway を使う。VM、ディスク、バックアップ、NAT Gateway と送信用 IP の料金が発生する。

- **初期化**　[インストール処理](modules/postgresql/install.sh.tftpl) は LUN 0 のデータディスクを `/srv/felix-postgres` にマウントし、データディレクトリをコンテナに渡す。マウントを確認できない場合は起動を中止する。OS の更新やディスク容量の監視は運用者が行う。
- **接続**　アプリのサブネットからのみ TCP 5432 を許可する。API、Worker、移行ジョブに Key Vault の CA 証明書を `/run/felix/database-ca` として渡す。接続 URL は `sslmode=verify-full` でホスト名と証明書を検証する。DB の管理には Azure VM の Run Command を使用できる。SSH は公開しない。
- **バックアップ**　[Azure Backup](https://learn.microsoft.com/en-us/azure/backup/backup-azure-vms-introduction) で毎日 18:00 UTC（翌日 03:00 JST）に VM とデータディスクをバックアップする。保持日数は staging が7日、production が35日。単一 VM で自動フェイルオーバーと任意時点復元は備えていない。初回の復旧ポイントを確認し、別の隔離環境でディスクの復元と PostgreSQL の起動を確認しておく。
- **更新**　DB のイメージは [main.tf](modules/postgresql/main.tf) のダイジェストで固定する。同一メジャーの更新はバックアップを確認し、staging から順に基盤に反映する。アプリの通常リリースで DB コンテナを更新することはない。証明書は有効期間1年で、残り60日から Terraform が再発行する。月1回を目安に基盤の plan を確認し、有効期限前に適用する。DB の更新と証明書更新時にはコンテナの再起動で接続が一時中断する。
- **既存 DB**　新規構築用。以前のマネージド DB を使用中の場合、先に移行先を別環境に構築し、データとロールを移行して接続先を切り替える。既存 DB を削除する Terraform の計画は適用しない。

## GitHub Actions から公開する

呼び出し元の `main` から [azure.yml](../../.github/workflows/azure.yml) を呼ぶ。`application` は基盤の `name` と一致させる。`target` が `staging` なら staging だけに公開する。`production` なら staging の成功後、同じ実行で得た2つのイメージをダイジェスト指定で本番へコピーする。

```yaml
name: Deploy to Azure
on:
  workflow_dispatch:
    inputs:
      target:
        type: choice
        required: true
        default: staging
        options: [staging, production]

permissions: {}

jobs:
  deploy:
    if: github.ref == 'refs/heads/main'
    permissions:
      contents: read
      id-token: write
    uses: felix-platform/felix/.github/workflows/azure.yml@<commit>
    with:
      application: crm
      target: ${{ inputs.target }}
```

- 呼び出し元に `web` と `backend` ターゲットのあるルートの `Dockerfile`、`infra/azure/migration` と `infra/azure/apps` の Terraform 設定とロックファイルを用意する。移行ジョブは `job_name`、アプリは `origin` を出力する。基盤は別途適用するため、専用リポジトリで管理することもできる。
- 呼び出し元の GitHub Environments に `staging` と `production` を作り、デプロイ元を `main` に制限する。本番に承認者を設定する。環境ごとに Azure OIDC を設定し、変数 `AZURE_CLIENT_ID`、`AZURE_TENANT_ID`、`AZURE_SUBSCRIPTION_ID`、`TF_STATE_STORAGE`、`AZURE_DEPLOYMENT`（基盤の `deployment` 出力の JSON）を用意する。本番だけ `STAGING_REGISTRY_ID` も必要。
- [環境別のワークフロー](../../.github/workflows/azure-release.yml) は [GitHub.com の job コンテキスト](https://docs.github.com/en/actions/reference/workflows-and-actions/contexts#job-context) を使い、ワークフローと同じコミットの[スクリプト](scripts)を取得する。ビルドと Terraform は呼び出し元の作業ディレクトリで実行する。
- [公開処理](scripts/release.sh) は `felix-release-<環境名>` コンテナ内の `<アプリ名>/<環境名>/migration.tfstate` と `apps.tfstate` を使う。削除や置換を含む計画では停止する。移行ジョブの成功後にアプリを更新し、指定したイメージでリビジョンが稼働していることを確認する。

## イメージと権限の契約

- 各環境の ACR に `web`、`backend` を登録し、`sha256:` で始まるダイジェストを渡す。Web は 8080 番で配信し、`/auth/*` と `/graphql` を API に中継する。`/auth/me` が未ログインでも HTTP 200 を返すと準備完了になる。
- `backend` の既定コマンドで API が起動する。Worker は同一イメージの `node node_modules/.bin/felix worker` を実行する。出力先は `worker_output_path` にマウントする。Azure Files はアプリ用サブネットから利用する。
- API の Key Vault に `idp-issuer`、`idp-client-id`、`idp-client-secret` を別途設定する。API のセッション鍵は環境ごとに生成する。Worker の読み取り権限は実行用の `database-url` と `database-ca` に限定する。
- Job の `DATABASE_URL` は管理用 Vault の `felix_migrator`、`RUNTIME_DATABASE_URL` は `felix_runtime` 用。Job の `command` でアプリ固有のマイグレーション、実行用ログインの作成と権限設定、マスター投入を行う。通常の API と Worker は後者の URL だけを `DATABASE_URL` で受け取る。
- 基盤作成の実行者は固定し、ロール割り当てを作成する権限も用意する。基盤 state は DB パスワード、TLS と VM 管理用の秘密鍵、セッション鍵、ストレージキーを含む。環境別の非公開バックエンドでアクセス制御し、リリース用 ID と分離する。出力の `deployment` に秘密値は含めない。
