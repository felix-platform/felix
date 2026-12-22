# 既存の Azure Container App を更新する

既に Felix Auth のコンテナが稼働している環境では、[共通ワークフロー](../../../../.github/workflows/auth.yml) に `existing_azure: true` を指定する。既存の URL、DB、マネージド ID、シークレット参照、CPU、メモリを維持する。イメージの配備に DB の管理権限は使わない。新しい DB やジョブも作らない。スキーマ変更を伴うリリースでは事前に移行を済ませる。

## 対象

Azure は既存アプリの取得時にシークレットの値を返さない。取得結果を使った全体更新を避け、[Container Apps の PATCH](https://learn.microsoft.com/en-us/rest/api/resource-manager/containerapps/container-apps/update?view=rest-resource-manager-containerapps-2025-01-01) で `properties.template.containers` のみを送る。シークレット定義、イングレス、マネージド ID は送信しない。配備用 ID には対象アプリの更新権限と、接続先のマネージド環境での `Microsoft.App/managedEnvironments/join/action` が必要になる。

- `<application>-staging` と `<application>-production` の Container App が、それぞれ同名の単一コンテナを 8080 番で公開している。起動コマンド、追加ボリューム、独自プローブのある環境は更新しない。
- `PGHOST`、`PGUSER`、`PGDATABASE`、`ORIGIN`、`DEPLOYMENT` は既存の値を使う。`PGPASSWORD`、`ADMIN_PASSWORD`、`BETTER_AUTH_SECRET`、任意の `PG_CA_CERT`、本番の `SMTP_PASSWORD` は既存のシークレット参照を使う。未対応の環境変数があれば停止する。
- STG でメール OTP を有効にしている場合は、既存の `STAGING_OTP_FROM`、`STAGING_OTP_RECIPIENT` と `STAGING_OTP_AZURE_CONNECTION_STRING` のシークレット参照を維持する。送信元と宛先は各1件とし、アドレスを含む plan と state の閲覧権限を制限する。3項目が未設定なら送信は無効のままになる。部分設定と本番での指定は拒否する。
- 各アプリのマネージド ID は対応する ACR からイメージを取得できる。ステージング用の ACR と Container App は同じリソースグループに置く。本番の配備用 ID にステージングのアプリ・リビジョンと ACR の読み取り、本番 ACR の[インポート権限](https://learn.microsoft.com/en-us/azure/container-registry/container-registry-import-images)を付与する。

## 呼び出し元の構成

運用リポジトリの `infra/environments/<application>-<environment>/main.tf` に専用の Azure Blob バックエンドと次の設定を用意する。`<commit>` はワークフローとモジュールで同じ40桁の Felix コミット SHA を指定する。`terraform providers lock -platform=linux_amd64` で作成した `.terraform.lock.hcl` を各ルートに含める。

以前の構成から更新する場合は、モジュールの参照先と、呼び出し側でパスを検証している箇所を一緒に `infra/azure/auth/existing` に変更する。Terraform のモジュール名と state のキーはそのまま使う。

既存の state に `module.felix_auth.azapi_update_resource.release` がある場合、更新前に state を保全し、対象のアドレスだけを `terraform state rm` で管理対象から外す。初回適用や旧定義がない場合は不要。新しい `azapi_resource_action.release` の初回の `create` は既存アプリへの部分更新を表す。アクション自体は外部の変更を検出しないため、配備後は稼働リビジョンとイメージも照合する。

```hcl
terraform {
  required_providers {
    azapi = { source = "Azure/azapi", version = "~> 2.14.0" }
  }
}

provider "azapi" {}

module "felix_auth" {
  source = "git::https://github.com/felix-platform/felix.git//infra/azure/auth/existing?ref=<commit>"
  image  = trimspace(file("${path.module}/../../felix-auth/image.txt"))
  target = {
    application              = "login"
    environment              = "production"
    resource_group           = "rg-login-production"
    registry                 = "loginprod.azurecr.io"
    origin                   = "https://login-production.example.azurecontainerapps.io"
    other_environment_origin = "https://login-staging.example.azurecontainerapps.io"
    staging_resource_group   = "rg-login-staging"
  }
  smtp = {
    host = "smtp.example.com"
    user = "mailer"
    from = "login@example.com"
  }
}

output "release" { value = module.felix_auth.release }
```

ステージングでは `smtp` と `staging_resource_group` を省略し、環境別の設定を差し替える。`origin` は Container App の既定 FQDN に合わせる。`infra/felix-auth/image.txt` に配布済みの `ghcr.io/felix-platform/felix-auth@sha256:…` を1行で保存する。

呼び出し元のジョブには `contents: read`、`id-token: write`、`packages: read` を許可する。リポジトリ変数 `AZURE_TENANT_ID` と `AZURE_SUBSCRIPTION_ID` を設定し、配備先に応じた OIDC クライアント ID を渡す。

```yaml
uses: felix-platform/felix/.github/workflows/auth.yml@<commit>
with:
  application: login
  cloud: azure
  existing_azure: true
  target: production
  operation: plan
  azure_client_id: ${{ vars.PRODUCTION_DEPLOY_CLIENT_ID }}
  image: ${{ needs.validate.outputs.image }}
```

`main` は `staging`、`release` は `production` を指定する。`operation: plan` は差分の確認だけを行う。`apply` のときも対象と差分を確認し、削除を含む計画は拒否する。

ステージングの初回配備では非公開 GHCR の読み取りを許可する。ジョブトークンで取得できない場合は `FELIX_GHCR_USER`（変数）と `secrets.ghcr_token`（読み取り用トークン）を使用する。本番ではステージングの最新リビジョンが同じダイジェストで全トラフィックを受け、DB と OIDC の確認に成功した後、ACR 間でイメージを転送する。復旧時もステージングから同じ手順で進める。
