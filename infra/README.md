# Felix のデプロイ

[AWS](aws) と [Azure](azure) で同じ構成を使う。アプリと認証サーバーは別々に配備し、それぞれ専用の DB と Terraform state を持つ。

| ディレクトリ | AWS | Azure | 役割 |
| --- | --- | --- | --- |
| `app/` | [アプリ](aws/app) | [アプリ](azure/app) | Web、API、任意の Worker と DB 移行 |
| `auth/` | [認証サーバー](aws/auth) | [認証サーバー](azure/auth) | 複数のアプリで共有する Felix Auth とその DB 移行 |
| `modules/` | [共通部品](aws/modules) | [共通部品](azure/modules) | ネットワーク、DB、コンテナなどのリソース定義 |

`app/` と `auth/` の各 `foundation/` で基盤を作る。通常のリリースでは GitHub Actions が以下を自動で行う。

1. 新しいバックエンドのイメージをレジストリに登録し、ダイジェストを確認する。
2. `stage = "migration"` で `terraform apply` を実行し、`migration.tf` のタスクやジョブにそのイメージを指定する。
3. 移行用の権限でタスクやジョブを起動して、完了を待つ。失敗したらここで止める。
4. 成功した場合だけ `stage = "apps"` で `terraform apply` を実行し、同じダイジェストでサービスを更新する。

移行とサービスはそれぞれ `migration.tfstate` と `apps.tfstate` を使う。同じ state で `stage` を切り替えると、もう一方のリソースが削除対象になる。移行中も旧版は稼働するため、DB の変更は旧版と互換性を保つ。

## 既存のアプリで参照先を更新する場合

呼び出し元のモジュール名、バックエンド、state キーは維持し、ワークフローと Terraform の参照コミットを揃える。`<cloud>` は `aws` または `azure` に置き換える。

| 呼び出し元 | 新しいモジュールのパス | 入力の変更 |
| --- | --- | --- |
| 基盤 | `infra/<cloud>/app/foundation` | なし |
| DB 移行 | `infra/<cloud>/app` | `stage = "migration"` と `command` を指定。AWS の `workload` は削除 |
| サービス | `infra/<cloud>/app` | `stage = "apps"` を指定 |

`terraform init` を再実行し、各 `terraform plan` で `moved` による移動を確認する。意図しない削除や再作成がある場合は適用しない。

## Felix Auth をデプロイする

既に Azure Container Apps で Felix Auth を運用している場合は、[既存環境の更新手順](azure/auth/existing)を使う。以下は新しい環境を構築する場合の手順。

複数の Felix アプリで使う認証サーバーを環境ごとに1つ作る。初回はこのリポジトリの Terraform で専用の基盤を作成する。リリースは非公開の運用リポジトリから [auth.yml](../.github/workflows/auth.yml) を呼ぶ。呼び出し元に Dockerfile や Terraform のコピーは不要。

| 配備先 | 初回構築 | DB 移行 | 認証サーバー |
| --- | --- | --- | --- |
| AWS | [VPC、ALB、ECR、RDS for PostgreSQL 17](aws/auth/foundation/main.tf) | [ECS タスク](aws/auth/migration.tf) | [ECS on Fargate](aws/auth/api.tf) |
| Azure | [VNet、ACR、Azure Database for PostgreSQL 17](azure/auth/foundation/main.tf) | [Container Apps Job](azure/auth/migration.tf) | [Container Apps](azure/auth/api.tf) |

API、管理画面、ログイン画面は1つのイメージで起動する。Worker、成果物ストレージ、別の Web コンテナは作らない。既存アプリの基盤や state は流用しない。この手順では空の DB を作成する。既存ユーザーの移行や接続アプリの切り替えは含まない。

### 公開クライアントを手動で登録する

「Felix SDK（公開クライアント）」に対応した Felix Auth を使う。従来の `v1.0.0` ではシークレットを使うサーバーアプリのみ作成できる。認証サーバーには、アプリ登録のための鍵や追加インフラは不要。

1. ステージングと本番を分け、それぞれのアプリ基盤に対応する認証サーバーの HTTPS オリジンを `felix_idp_issuer` として指定する。
2. 同じ環境の Felix Auth に管理者でサインインする。「アプリケーションを作成」で「Felix SDK（公開クライアント）」を選び、アプリ名とアプリ側の `deployment.origin` 末尾に `/` を加えた URL を入力する。
3. 発行された公開 ID をアプリの GitHub Environment の **Variables** に `FELIX_IDP_CLIENT_ID` として保存する。Azure は `staging`・`production`、AWS は `aws-staging`・`aws-production` を使う。値は環境ごとに発行する。
4. アプリを配備する。Web はビルド時、API は起動時に同じ公開 ID と発行元を受け取る。ブラウザのログイン先と `client_id` が対象環境と一致し、ログイン後に登録した URL に戻ることを確認する。

配備ジョブは公開 ID の有無と形式を確認する。ID と戻り先の変更は管理者だけが管理画面で行う。

### 1. 基盤を作成する

Terraform 1.11 以上を使う。対象のクラウドを選び、以下の例を各ディレクトリの `staging.tfvars` に保存して値を置き換える。`production` には別のネットワーク、ホスト名、state を用意する。基盤 state に DB パスワード、初期管理者パスワード、署名用の秘密値が入るため、リリース用の ID からは読み取れない保存先を使う。

#### AWS

[前提と権限](aws/README.md)を確認し、Route 53 のパブリックゾーン、未使用のホスト名、GitHub OIDC プロバイダー、基盤用とリリース用の S3 バケットを準備する。`github.repository` は OIDC subject のリポジトリ部分に合わせる。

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
cd infra/aws/auth/foundation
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

#### Azure

[前提と権限](azure/README.md)を確認し、基盤 state 用のストレージとコンテナ、リリース state 用ストレージに `felix-release-staging` と `felix-release-production` のコンテナを用意する。

```hcl
settings = {
  environment     = "staging"
  subscription_id = "00000000-0000-0000-0000-000000000000"
  vnet_cidr       = "10.80.0.0/16"
}
```

```sh
cd infra/azure/auth/foundation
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

### 2. GitHub Environments を設定する

呼び出し元の運用リポジトリに対象クラウドの Environment を用意する。配備元を `main` に限定し、本番に承認者を設定する。`deployment` の JSON は `terraform output -json deployment` の結果をそのまま使う。

| Environment | 環境変数（Variables） |
| --- | --- |
| `auth-aws-staging`、`auth-aws-production` | `AWS_DEPLOYMENT` に deployment の JSON、`AWS_DEPLOY_ROLE_ARN` に deploy_role_arn、`TF_STATE_BUCKET` にリリース用バケット名 |
| `auth-azure-staging`、`auth-azure-production` | `AZURE_DEPLOYMENT` に deployment の JSON、`AZURE_CLIENT_ID`、`AZURE_TENANT_ID`、`AZURE_SUBSCRIPTION_ID`、`TF_STATE_STORAGE` にリリース用ストレージ名 |

- AWS は同一リージョンを使う。別アカウントに昇格する場合は本番で `github.staging_account_id` と `STAGING_AWS_ACCOUNT_ID` を合わせ、ステージング ECR の `backend` を本番ロールから読み取れるようにする。
- Azure の OIDC は上記 Environment 名に合わせる。リリース用 ID に対象のリソースグループでの Container Apps 更新とジョブ実行、レジストリと環境の読み取り、マネージド ID の割り当て、該当する state コンテナの読み書きを許可する。ステージングには ACR への push を許可する。本番の `STAGING_REGISTRY_ID` にステージングの `deployment.registry_id` を設定し、本番 ID にステージングからの読み取りと[本番 ACR へのインポート](https://learn.microsoft.com/en-us/azure/container-registry/container-registry-import-images)を許可する。
- 非公開の GHCR パッケージ `felix-auth` の [Manage Actions access](https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility) で、呼び出し元の非公開リポジトリに Read を付与する。これでステージングはジョブの `GITHUB_TOKEN` を使える。別組織の運用リポジトリなどで必要な場合は、ステージングの Environment に `FELIX_AUTH_USER`（変数）と `FELIX_AUTH_TOKEN`（`read:packages` 付きの classic PAT を Secret として保存）を設定する。

### 3. 既存イメージをリリースする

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

### 4. アプリを接続する

`deployment.origin` を開く。初回管理者は `admin@felix.test`。初期パスワードは AWS の `<name>-<environment>/ADMIN_PASSWORD` または Azure の実行用 Vault の `admin-password` にある。`auth.provider` が `"felix"` のアプリは[公開クライアントの手動登録](#公開クライアントを手動で登録する)に従う。

従来の `"oidc"` ではアプリごとにクライアントを作成し、コールバックを `https://<アプリのホスト名>/auth/callback` に設定する。

[Felix SDK](../packages/auth/oidc.ts) 側には `IDP_ISSUER` に認証サーバーの `origin`、`IDP_CLIENT_ID` と `IDP_CLIENT_SECRET` に発行した値を登録する。アプリの `APP_ORIGIN` はアプリ自身の URL を使う。ログイン時に SDK は `openid email` を要求する。
