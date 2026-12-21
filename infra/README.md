# Felix のデプロイ

[AWS](aws) と [Azure](azure) で同じ構成を使う。アプリと認証サーバーは別々に配備し、それぞれ専用の DB と Terraform state を持つ。

| ディレクトリ | AWS | Azure | 役割 |
| --- | --- | --- | --- |
| `app/` | [アプリ](aws/app) | [アプリ](azure/app) | Web、API、任意の Worker と DB 移行 |
| `auth/` | [認証サーバー](aws/auth) | [認証サーバー](azure/auth) | 複数のアプリで共有する Felix Auth とその DB 移行 |
| `modules/` | [共通部品](aws/modules) | [共通部品](azure/modules) | ネットワーク、DB、コンテナなどのリソース定義 |

## デプロイの振り分け

アプリのリポジトリから [aws.yml](../.github/workflows/aws.yml) または [azure.yml](../.github/workflows/azure.yml) を呼ぶ。`main` は `staging`、`release` は `production` を選ぶ。[差分判定](../.github/workflows/release-scope.yml) はクラウドの認証情報を使わずに行う。

| 呼び出し元の変更 | マージ後の動作 |
| --- | --- |
| `apps/`、`packages/`、`src/`、Dockerfile、`.dockerignore`、ルートの npm・TypeScript・ESLint 設定 | [アプリを配備](../.github/workflows/app.yml)。DB スキーマや移行 SQL の変更もここに含む |
| `infra/<cloud>/<target>/`、`infra/<cloud>/modules/`、`infra/modules/` | [基盤を配備](../.github/workflows/infra.yml)。対象環境のネットワーク、DB、権限などを更新 |
| アプリとインフラの両方 | エラー。どちらの配備も始めない |
| Markdown、`docs/`、対象外のクラウドや環境、その他の対象外ファイルだけ | 配備しない |

`<cloud>` は `aws` または `azure`、`<target>` は `staging` または `production`。たとえば Azure の `main` では `infra/azure/staging/` が対象で、`infra/azure/production/` と `infra/aws/` は対象外になる。配備用スクリプトや初期構築用の `infra/<cloud>/apps/` だけを変更しても自動配備しない。これらの設定や対象外環境のインフラとアプリの変更を混在させた場合もエラーにする。

PR では分岐点からの差分だけを検査する。混在した PR のマージを禁止するには、呼び出し元のルールセットで `scope` を必須チェックにする。push では直前の SHA と比較して再判定する。比較元のないブランチ作成時には自動配備しない。作成後の変更を PR で反映する。

### 基盤を配備する

[基盤フロー](../.github/workflows/infra.yml) は、保存した計画に `terraform apply` を1回実行する。Terraform ルートは呼び出し元の `infra/<cloud>/<target>/`。環境ごとに `.terraform.lock.hcl` をコミットし、`module` から `infra/<cloud>/app/foundation` を参照する。出力名は `deployment` とする。実行前に state の保存先と GitHub OIDC の接続先を用意し、アプリの公開用 ID から基盤の state を読み書きできないようにする。

| GitHub Environment | 事前に用意する Variables | 基盤 state |
| --- | --- | --- |
| `infra-aws-staging` / `infra-aws-production` | `AWS_INFRA_ROLE_ARN`、`AWS_ACCOUNT_ID`、`AWS_REGION`、`TF_INFRA_BUCKET` | S3 の `foundation/<アプリ名>/<target>/terraform.tfstate` |
| `infra-azure-staging` / `infra-azure-production` | `AZURE_INFRA_CLIENT_ID`、`AZURE_TENANT_ID`、`AZURE_SUBSCRIPTION_ID`、`TF_INFRA_STORAGE` | `felix-infra-<target>` コンテナの `<アプリ名>/<target>/foundation.tfstate` |

基盤専用の Environment で配備ブランチと承認者を設定する。追加の入力は `TF_INFRA_VARS_JSON` に JSON オブジェクトで指定できる。たとえば `{"felix_idp_issuer":"https://login.example.com"}`。秘密値は Variables に入れない。[基盤用スクリプト](../.github/scripts/foundation.sh) は配備対象と計画を照合し、削除、置換、アプリのタスクやサービスの操作を拒否する。

初回と基盤の出力変更時は、`terraform output -json deployment` をアプリ用 Environment の `AWS_DEPLOYMENT` または `AZURE_DEPLOYMENT` に反映する。公開クライアントの ID は[手動で登録する](#公開クライアントを手動で登録する)。

### アプリを配備する

[アプリフロー](../.github/workflows/app.yml) は既存のジョブとサービスに対して実行する。Terraform のインストール、state へのアクセス、基盤変更の権限は不要。

1. クラウドのアカウント、環境、レジストリを照合し、バックエンドと Web のイメージを ECR または ACR に push する。配備には検証済みのダイジェストを使う。
2. [AWS](../.github/scripts/aws/deploy.sh) は移行用の ECS タスク定義を登録してその ARN で起動する。[Azure](../.github/scripts/azure/deploy.sh) は既存の Job テンプレートを取得し、今回の実行だけイメージを差し替える。
3. AWS は対象タスクの終了コード 0、Azure は対象の実行 ID の `Succeeded` を待つ。失敗やタイムアウト、移行中の別リビジョンへの切り替えを検出した場合は、サービスを更新しない。
4. 移行と同じバックエンドイメージを使い、API と Web を同時に更新する。Worker が有効なら別サービスも更新する。稼働中のリビジョンと HTTP 200 を確認する。確認先は公開クライアントが `/auth/health`、従来の OIDC が `/auth/me`。

再試行すると DB 移行も再実行する。旧版と互換性があり、繰り返し実行できる移行を用意する。失敗時に実行済みの SQL は戻らない。サービス更新中に失敗した場合は API と Worker の両方の稼働状況を確認する。

### 初回にアプリの実行環境を用意する

新しい環境では基盤を作成し、初回用イメージを登録する。サービスと移行ジョブの作成はインフラ管理者が専用の Terraform ルート `infra/<cloud>/apps/` で行う。環境ごとに state を分け、アプリの公開ロールには渡さない。通常のアプリ配備と基盤の自動配備はこのルートを実行しない。

```hcl
variable "provision_services" {
  type    = bool
  default = true
}

module "apps" {
  source = "git::https://github.com/felix-platform/felix.git//infra/azure/app?ref=<commit>"

  deployment          = var.deployment
  backend_digest      = var.backend_digest
  web_digest          = var.web_digest
  felix_idp_client_id = var.felix_idp_client_id
  command             = ["npm", "run", "deploy:db"]
  provision_services  = var.provision_services
}
```

`deployment` は基盤の出力、`command` はバックエンドイメージ内で動くアプリ固有のコマンド。AWS では `source` の `azure` を `aws` に変更し、ルートに `output "task_templates" { value = module.apps.task_templates }` も追加する。

1. 空の DB ではまず `provision_services = false` で移行用タスク定義またはジョブだけを作成する。既にサービスのある環境で false に戻すと削除が計画されるため使用しない。
2. [AWS の初回移行](aws/README.md#初回の-db-移行) または [Azure の初回移行](azure/README.md#初回の-db-移行) を実行する。
3. 成功を確認してから同じダイジェストで `provision_services = true` とし、サービスを作成する。以降、バージョンの切り替えはアプリフローに任せる。

## 既存のアプリで参照先を更新する場合

既存のサービス、移行タスクまたはジョブがあれば再作成は不要。旧ワークフローを停止し、[AWS](aws/README.md) または [Azure](azure/README.md) の呼び出し例に合わせて参照先を更新する。`AWS_DEPLOYMENT` または `AZURE_DEPLOYMENT` と公開クライアントの設定は引き続き使う。アプリフローへの切り替えだけなら state の移動も不要。古い配備ルートを再適用すると過去のイメージに戻る可能性がある。

- 基盤は `infra/<cloud>/app/foundation` に参照先を変更する。AWS のアプリ用ロールでは S3 の state 操作権限と ECS サービスの作成権限が外れる。Azure では旧リリース用のストレージ権限を別途見直す。
- 初期構築用の Terraform も更新する場合は、従来のサービス用ルートと `module "apps"` を維持したまま上の `app` モジュールを使い、`provision_services` は true とする。旧移行用 state がある場合だけ次の手順で引き継ぐ。
- Terraform は [ECS のサービスが参照するタスク定義](aws/app/api.tf) と [Azure の Web・API](azure/app/api.tf)・[Worker](azure/app/worker.tf) のイメージ変更を無視する。実行コマンドや権限の変更はインフラ側で管理する。

### 既存の移行タスクやジョブを引き継ぐ

旧 `migration.tfstate` と `apps.tfstate` を統合する場合は、リリースを止めて環境ごとに一度移動する。新規構築と [既存 Azure 専用の更新経路](azure/auth/existing) では不要。基盤の state には移動しない。

1. 旧版の移行用とサービス用のルートで、それぞれのリモートバックエンドを初期化する。`terraform state pull` で両方のバックアップを非公開の作業場所に保存する。`terraform state list` でアドレスと対象環境を確認する。
2. [Terraform の state 移動手順](https://developer.hashicorp.com/terraform/language/state/refactor) に沿ってローカルコピーを移し替える。下表の `<resource>` を使い、移行元は `module.migration.<resource>`、移行先は通常アプリで `module.apps.module.migration.<resource>`、Auth で `module.migration.<resource>` とする。

| クラウド | `<resource>` |
| --- | --- |
| AWS | `aws_ecs_task_definition.task` |
| Azure | `azurerm_container_app_job.migration` |

たとえば Azure の通常アプリでは、バックアップとは別の作業用コピーに対して次を実行する。

```sh
terraform state mv -state=migration.tfstate -state-out=apps.tfstate \
  module.migration.azurerm_container_app_job.migration \
  module.apps.module.migration.azurerm_container_app_job.migration
```

3. 移動後の両方の一覧とリソース ID を照合し、各コピーを対応する旧ルートから `terraform state push` で戻す。競合時は強制上書きしない。旧移行ルートの実行は終了する。
4. 新しい参照先で `terraform init` と `terraform plan` を実行する。アプリでは移行ジョブの実行やイメージの巻き戻しが含まれないことを確認する。独立した Auth の場合だけ、移行実行用の `terraform_data` が追加される。意図しない削除や再作成があれば適用しない。

## Felix Auth をデプロイする

既に Azure Container Apps で Felix Auth を運用している場合は、[既存環境の更新手順](azure/auth/existing)を使う。以下は新しい環境を構築する場合の手順。

複数の Felix アプリで使う認証サーバーを環境ごとに1つ作る。初回はこのリポジトリの Terraform で専用の基盤を作成する。リリースは非公開の運用リポジトリから [auth.yml](../.github/workflows/auth.yml) を呼ぶ。新規構成の Auth は[専用のリリース処理](../.github/scripts/auth-release.sh)で DB 移行とサービス更新を1回の Terraform 適用にまとめる。旧版の移行ジョブとサービスを別の state で管理している場合は[統合手順](#既存の移行タスクやジョブを引き継ぐ)を先に確認する。呼び出し元に Dockerfile や Terraform のコピーは不要。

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
