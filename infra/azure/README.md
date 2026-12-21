# Azure 向け Terraform モジュールと共通デプロイ

共通の認証サーバーには [Felix Auth 専用の構築手順](../README.md#felix-auth-をデプロイする) と [Azure 用の実行設定](auth) を使う。以下は通常のアプリ向けの手順。既存の環境では[参照先の更新手順](../README.md#既存のアプリで参照先を更新する場合)も確認する。

顧客の Azure サブスクリプションに Felix アプリを配置する。Terraform 1.11 以上を使い、呼び出し側で AzureRM 4.x のプロバイダーと state の保存先を設定する。

## Felix Auth で公開クライアントを使う場合

基盤の `felix_idp_issuer` に、同じ環境の認証サーバーの HTTPS オリジンを設定する。基盤作成後に[管理画面でアプリを登録](../README.md#公開クライアントを手動で登録する)し、GitHub Environment（`staging` と `production`）の Variables に公開 ID を `FELIX_IDP_CLIENT_ID` として保存する。GitHub Actions はこの値を `TF_VAR_felix_idp_client_id` でアプリの Terraform へ渡す。アプリ側のリリース用ルートで `variable "felix_idp_client_id" { type = string }` を定義し、アプリモジュールに `felix_idp_client_id = var.felix_idp_client_id` を渡す。

Web の Dockerfile はビルド用ステージで `ARG VITE_FELIX_IDP_CLIENT_ID` と `ARG VITE_FELIX_IDP_ISSUER` を定義する。[イメージ作成処理](../../.github/scripts/azure/images.sh) が環境ごとの公開 ID と発行元だけを渡す。API は実行時に `FELIX_IDP_ISSUER`、`FELIX_IDP_CLIENT_ID`、`APP_ORIGIN` を受け取る。公開 ID や発行元を変更したら Web を再ビルドし、API と一緒に配備する。

以下のサーバーアプリの登録、ID・シークレット設定、`/auth/callback` は `felix_idp_issuer` を省略した従来の OIDC アプリにだけ適用する。

## モジュール構成

[基盤の main.tf](modules/foundation/main.tf) は環境ごとの名前と設定を決め、リソースグループ、共通の Container Apps 環境、API・Worker・移行ジョブ用のマネージド ID を管理する。基盤から次の6モジュールを呼び出す。

| モジュール | 管理対象 |
| --- | --- |
| [network](modules/network) | VNet、Container Apps と PostgreSQL の委任サブネット |
| [postgresql](modules/postgresql) | Azure Database for PostgreSQL Flexible Server（17）、DB、プライベート DNS、バックアップ保持期間、接続情報 |
| [container-registry](modules/container-registry) | ACR と各マネージド ID の `AcrPull` 権限 |
| [key-vault](modules/key-vault) | 実行用と移行用の Vault、DB 接続先、セッション鍵、読み取り権限 |
| [storage](modules/storage) | ストレージアカウント、Azure Files 共有、Container Apps 環境への登録 |
| [monitoring](modules/monitoring) | Log Analytics ワークスペースとログ保持期間 |

## 適用順序

| モジュール | 適用時期 | 管理対象 |
| --- | --- | --- |
| [app/foundation](app/foundation) | 初回と基盤変更時 | 上記の共通リソースと6モジュール |
| [app/migration.tf](app/migration.tf) | リリースごと | 登録済みバックエンドイメージを使う手動起動の Container Apps Job |
| [app/api.tf](app/api.tf) | 移行成功後 | 同じネットワークを共有する Web・API の2コンテナと、非公開の DBOS Worker |

各段階に専用の Terraform state を用意する。基盤の `deployment` 出力と ACR への push 後に確認した `backend_digest` を両方の段階に渡す。`source = "git::https://github.com/felix-platform/felix.git//infra/azure/app?ref=<commit>"` は共通で、移行時には `stage = "migration"` と `command` を、サービス更新時には `stage = "apps"` と `web_digest` を指定する。Job の作成後に CI が起動し、**その実行 ID** の成功を待つ。CI は実行順序とビルドを管理し、イメージの変更は Terraform に任せる。

```hcl
module "azure" {
  source      = "git::https://github.com/felix-platform/felix.git//infra/azure/app/foundation?ref=<commit>"
  name        = "crm"
  environment = "staging"
  vnet_cidr   = "10.40.0.0/16"
}

output "deployment" {
  value = module.azure.deployment
}
```

`<commit>` は基盤、移行ジョブ、アプリ、ワークフローで同じコミットに固定する。`environment` は `staging` または `production`。環境別にネットワーク帯域とサブスクリプションを選択する。リソース名には環境名を付ける。DB バックアップは staging で7日、production で35日保持する。DB とファイル共有には誤削除防止を設定している。サイジング、冗長化、復旧方針、監視通知は運用要件に合わせて設計する。

リージョンの既定値は `japaneast`、PostgreSQL の既定の SKU は `B_Standard_B1ms`。IdP に登録するコールバック URL は `${module.azure.deployment.origin}/auth/callback` を使う。

DB は[専用サブネット](https://learn.microsoft.com/azure/postgresql/network/concepts-networking-private)に置き、パブリック接続を無効にする。接続先には Flexible Server の FQDN を使い、TLS でホスト名と証明書を検証する。ストレージは 32 GiB から自動拡張する。[自動バックアップからの復元](https://learn.microsoft.com/azure/postgresql/backup-restore/concepts-backup-restore)は新しいサーバーを作るため、切り替え前に実行用・移行用の両方の接続先を確認する。

Worker は既定で有効。Worker を使わないアプリでは、初回構築時に基盤の `module "azure"` で `worker_enabled = false` を指定する。Worker 専用のマネージド ID、ACR と Key Vault の権限、Azure Files 用のストレージは作成されない。アプリ側は `deployment.worker_enabled` を参照する。既存のファイル共有には削除保護があるため、この設定は稼働中の Worker の一時停止には使わない。

## GitHub Actions から公開する

アプリのリポジトリで [azure.yml](../../.github/workflows/azure.yml) を呼ぶ。`application` は基盤の `name` と一致させる。`main` への push は `staging`、`release` への push は `production` だけを更新する。どちらも対象のコミットから Web とバックエンドをビルドし、自環境の ACR に登録してダイジェストを照合する。環境間でイメージをコピーする権限は不要。

```yaml
name: Deploy to Azure
on:
  push:
    branches: [main, release]

permissions: {}

jobs:
  deploy:
    permissions:
      contents: read
      id-token: write
    uses: felix-platform/felix/.github/workflows/azure.yml@<commit>
    with:
      application: crm
      target: ${{ github.ref == 'refs/heads/release' && 'production' || 'staging' }}
```

- 呼び出し元に `web` と `backend` ターゲットのあるルートの `Dockerfile`、`infra/azure/migration` と `infra/azure/apps` の Terraform 設定とロックファイルを用意する。`module.migration.name` を `job_name` として、`module.apps.origin` を `origin` として出力する。基盤は別途適用するため、専用リポジトリで管理することもできる。
- GitHub Environments のデプロイ元を `staging` は `main`、`production` は `release` ブランチだけに限定する。環境ごとに Azure OIDC を設定し、変数 `AZURE_CLIENT_ID`、`AZURE_TENANT_ID`、`AZURE_SUBSCRIPTION_ID`、`TF_STATE_STORAGE`、`AZURE_DEPLOYMENT`（基盤の `deployment` 出力の JSON）を用意する。各環境の公開用 ID に自環境の ACR への `AcrPush` を付与する。
- 共通ワークフローは [GitHub.com の job コンテキスト](https://docs.github.com/en/actions/reference/workflows-and-actions/contexts#job-context) を使い、ワークフローと同じコミットの[スクリプト](../../.github/scripts/azure)を取得する。ビルドと Terraform は呼び出し元の作業ディレクトリで実行する。
- [公開処理](../../.github/scripts/azure/release.sh) は `felix-release-<環境名>` コンテナ内の `<アプリ名>/<環境名>/migration.tfstate` と `apps.tfstate` を使う。削除や置換を含む計画では停止する。移行ジョブの成功後にアプリを更新し、指定したイメージでリビジョンが稼働していることを確認する。

## イメージと権限の契約

- 各環境の ACR に `web`、`backend` を登録し、`sha256:` で始まるダイジェストを渡す。Web は 8080 番で配信し、`/auth/*` と `/graphql` を API に中継する。Felix Auth は `/auth/health`、従来の OIDC は `/auth/me` が HTTP 200 を返すと準備完了になる。
- `backend` の既定コマンドで API が起動する。Worker は同一イメージの `node node_modules/.bin/felix worker` を実行する。出力先は `worker_output_path` にマウントする。Azure Files はアプリ用サブネットから利用する。
- 従来の OIDC の場合のみ API の Key Vault に `idp-issuer`、`idp-client-id`、`idp-client-secret` を別途設定する。API のセッション鍵は環境ごとに生成する。Worker の読み取り権限は実行用の `database-url` に限定する。
- Job の `DATABASE_URL` は管理用 Vault の `felix_migrator`、`RUNTIME_DATABASE_URL` は `felix_runtime` 用。Job の `command` でアプリ固有のマイグレーション、実行用ログインの作成と権限設定、マスター投入を行う。通常の API と Worker は後者の URL だけを `DATABASE_URL` で受け取る。
- 基盤作成の実行者は固定し、ロール割り当てを作成する権限も用意する。基盤 state は DB パスワード、セッション鍵、ストレージキーを含む。環境別の非公開バックエンドでアクセス制御し、リリース用 ID と分離する。出力の `deployment` に秘密値は含めない。
