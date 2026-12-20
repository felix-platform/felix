# Felix Auth をデプロイする

既に Azure Container Apps で Felix Auth を運用している場合は、[既存環境の更新手順](azure/existing)を使う。以下は新しい環境を構築する場合の手順。

複数の Felix アプリで使う認証サーバーを環境ごとに1つ作る。初回はこのリポジトリの Terraform で専用の基盤を作成する。リリースは非公開の運用リポジトリから [auth.yml](../../.github/workflows/auth.yml) を呼ぶ。呼び出し元に Dockerfile や Terraform のコピーは不要。

| 配備先 | 初回構築 | DB 移行 | 認証サーバー |
| --- | --- | --- | --- |
| AWS | [VPC、ALB、ECR、RDS for PostgreSQL 17](aws/main.tf) | [ECS タスク](aws/migration/main.tf) | [ECS on Fargate](aws/apps/main.tf) |
| Azure | [VNet、ACR、Azure Database for PostgreSQL 17](azure/main.tf) | [Container Apps Job](azure/migration/main.tf) | [Container Apps](azure/apps/main.tf) |

API、管理画面、ログイン画面は1つのイメージで起動する。Worker、成果物ストレージ、別の Web コンテナは作らない。既存アプリの基盤や state は流用しない。この手順では空の DB を作成する。既存ユーザーの移行や接続アプリの切り替えは含まない。

## アプリの自動登録を有効にする

公開クライアントに対応した Felix Auth を使い、`0003_managed_clients` を先に適用する。従来の `v1.0.0` では登録できない。ステージングと本番ごとに認証サーバーを用意し、異なる登録用キーを作る（例 `openssl rand -hex 32`）。専用基盤では `settings.enable_client_registration = true` にして基盤の `deployment` 出力を更新する。既定では無効。

- Azure はアプリ用 Key Vault の `felix-deploy-token` に保存する。既存 Container Apps を使う場合は `FELIX_DEPLOY_TOKEN` を事前にシークレット参照として追加する。既存ホストの更新はその参照を維持する。
- AWS は基盤が用意した Secrets Manager の `<名前>-<環境>/FELIX_DEPLOY_TOKEN` に値を設定する。登録用キーの値を Terraform の変数や出力には含めない。

同じキーを対象アプリの GitHub Environment の Secret `FELIX_DEPLOY_TOKEN` に登録する。Azure は `staging` と `production`、AWS は `aws-staging` と `aws-production`。発行元内のアプリを変更できるキーのため、環境の利用を信頼できるリリースブランチに限定し、本番には承認者を設定する。リポジトリ全体の Secret として共有しない。

アプリ側は `felix_idp_issuer` にその環境の認証サーバーの HTTPS オリジンを設定する。アプリを配備すると、再利用ワークフローが [登録処理](register-client.mjs) を実行する。入力には環境の `deployment` 出力を使う。承認前の PR、ビルド、アプリのコンテナにはキーを渡さない。

## 1. 基盤を作成する

Terraform 1.11 以上を使う。対象のクラウドを選び、以下の例を各ディレクトリの `staging.tfvars` に保存して値を置き換える。`production` には別のネットワーク、ホスト名、state を用意する。基盤 state に DB パスワード、初期管理者パスワード、署名用の秘密値が入るため、リリース用の ID からは読み取れない保存先を使う。

### AWS

[前提と権限](../aws/README.md)を確認し、Route 53 のパブリックゾーン、未使用のホスト名、GitHub OIDC プロバイダー、基盤用とリリース用の S3 バケットを準備する。`github.repository` は OIDC subject のリポジトリ部分に合わせる。

```hcl
settings = {
  environment    = "staging"
  account_id     = "123456789012"
  vpc_cidr       = "10.80.0.0/16"
  hostname       = "auth-staging.example.com"
  hosted_zone_id = "ZEXAMPLE"
  github = {
    repository     = "your-org/private-infra"
    release_bucket = "example-release-state"
  }
}
```

```sh
cd infra/auth/aws
terraform init -reconfigure -lockfile=readonly \
  -backend-config=bucket=example-foundation-state \
  -backend-config=region=ap-northeast-1 \
  -backend-config=key=auth/staging/foundation.tfstate
terraform plan -var-file=staging.tfvars -out=foundation.tfplan
terraform apply foundation.tfplan
terraform output -json deployment
terraform output -raw deploy_role_arn
```

本番用の `terraform output -json smtp_secrets` に示す4か所へ Secrets Manager のプレーンテキストで `SMTP_HOST`、`SMTP_USER`、`SMTP_PASSWORD`、`SMTP_FROM` の各値を登録する。

### Azure

[前提と権限](../azure/README.md)を確認し、基盤 state 用のストレージとコンテナ、リリース state 用ストレージに `felix-release-staging` と `felix-release-production` のコンテナを用意する。

```hcl
settings = {
  environment     = "staging"
  subscription_id = "00000000-0000-0000-0000-000000000000"
  vnet_cidr       = "10.80.0.0/16"
}
```

```sh
cd infra/auth/azure
terraform init -reconfigure -lockfile=readonly \
  -backend-config=storage_account_name=examplefoundationstate \
  -backend-config=container_name=foundation \
  -backend-config=key=auth/staging/foundation.tfstate
terraform plan -var-file=staging.tfvars -out=foundation.tfplan
terraform apply foundation.tfplan
terraform output -json deployment
terraform output -raw vault_name
```

本番の `vault_name` で示す実行用 Key Vault に `smtp-host`、`smtp-user`、`smtp-password`、`smtp-from` を登録する。

両クラウドとも送信元はメールアドレスを指定し、SMTP は TLS の 465 番を使う。ステージングでは実メールを送信しない。

## 2. GitHub Environments を設定する

呼び出し元の運用リポジトリに対象クラウドの Environment を用意する。配備元を `main` に限定し、本番に承認者を設定する。`deployment` の JSON は `terraform output -json deployment` の結果をそのまま使う。

| Environment | 環境変数（Variables） |
| --- | --- |
| `auth-aws-staging`、`auth-aws-production` | `AWS_DEPLOYMENT` に deployment の JSON、`AWS_DEPLOY_ROLE_ARN` に deploy_role_arn、`TF_STATE_BUCKET` にリリース用バケット名 |
| `auth-azure-staging`、`auth-azure-production` | `AZURE_DEPLOYMENT` に deployment の JSON、`AZURE_CLIENT_ID`、`AZURE_TENANT_ID`、`AZURE_SUBSCRIPTION_ID`、`TF_STATE_STORAGE` にリリース用ストレージ名 |

- AWS は同一リージョンを使う。別アカウントに昇格する場合は本番で `github.staging_account_id` と `STAGING_AWS_ACCOUNT_ID` を合わせ、ステージング ECR の `backend` を本番ロールから読み取れるようにする。
- Azure の OIDC は上記 Environment 名に合わせる。リリース用 ID に対象のリソースグループでの Container Apps 更新とジョブ実行、レジストリと環境の読み取り、マネージド ID の割り当て、該当する state コンテナの読み書きを許可する。ステージングには ACR への push を許可する。本番の `STAGING_REGISTRY_ID` にステージングの `deployment.registry_id` を設定し、本番 ID にステージングからの読み取りと[本番 ACR へのインポート](https://learn.microsoft.com/en-us/azure/container-registry/container-registry-import-images)を許可する。
- 非公開の GHCR パッケージ `felix-auth` の [Manage Actions access](https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility) で、呼び出し元の非公開リポジトリに Read を付与する。これでステージングはジョブの `GITHUB_TOKEN` を使える。別組織の運用リポジトリなどで必要な場合は、ステージングの Environment に `FELIX_AUTH_USER`（変数）と `FELIX_AUTH_TOKEN`（`read:packages` 付きの classic PAT を Secret として保存）を設定する。

## 3. 既存イメージをリリースする

運用リポジトリに次のワークフローを置き、`<commit>` を基盤と同じ Felix のコミット SHA に置き換える。Azure では `cloud: azure` を指定する。`application` は基盤の `settings.name` と合わせる（既定は `auth`）。

```yaml
name: Release Felix Auth
on:
  workflow_dispatch:
    inputs:
      target:
        type: choice
        options: [staging, production]
        default: staging
        required: true
permissions: {}
jobs:
  deploy:
    permissions:
      contents: read
      id-token: write
      packages: read
    uses: felix-platform/felix/.github/workflows/auth.yml@<commit>
    with:
      application: auth
      cloud: aws
      target: ${{ inputs.target }}
      image: ghcr.io/felix-platform/felix-auth@sha256:361b378274b2be387a904cfcc7de4634d91c43ad4132e005f85bae689f315d36
```

この例と既定のイメージは `v1.0.0`。更新時は GHCR への配布で得た `ghcr.io/felix-platform/felix-auth@sha256:…` に差し替える。可変タグは受け付けない。

1. ステージングの ECR または ACR にイメージをコピーし、ダイジェストを照合する。
2. 同じイメージの `npm run db:provision` で移行と実行ロールの準備を行う。成功後、実行用 DB 接続だけを渡してサービスを更新する。
3. 指定リビジョンの稼働、`/health` の DB 接続、`/.well-known/openid-configuration` の発行元を確認する。`production` を選ぶと、ステージングで確認したダイジェストをステージングのレジストリから本番にコピーし、同じ手順で更新する。

## 4. アプリを接続する

`deployment.origin` を開く。初回管理者は `admin@felix.test`。初期パスワードは AWS の `<name>-<environment>/ADMIN_PASSWORD` または Azure の実行用 Vault の `admin-password` にある。`auth.provider` が `"felix"` のアプリは[自動登録](#アプリの自動登録を有効にする)を設定して GitHub Actions から配備する。管理画面に表示された公開 ID と戻り先を、アプリの `/auth/config` と環境の `origin` に照らして確認する。

従来の `"oidc"` ではアプリごとにクライアントを作成し、コールバックを `https://<アプリのホスト名>/auth/callback` に設定する。

[Felix SDK](../../packages/auth/oidc.ts) 側には `IDP_ISSUER` に認証サーバーの `origin`、`IDP_CLIENT_ID` と `IDP_CLIENT_SECRET` に発行した値を登録する。アプリの `APP_ORIGIN` はアプリ自身の URL を使う。ログイン時に SDK は `openid email` を要求する。
