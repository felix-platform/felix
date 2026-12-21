# AWS 向け Terraform モジュールと共通デプロイ

共通の認証サーバーには [Felix Auth 専用の構築手順](../README.md#felix-auth-をデプロイする) と [AWS 用の実行設定](auth) を使う。以下は通常のアプリ向けの手順。既存の環境では[参照先の更新手順](../README.md#既存のアプリで参照先を更新する場合)も確認する。

Felix アプリを Amazon ECS on Fargate と Amazon RDS for PostgreSQL に配置する。アプリ側が環境設定、Dockerfile、DB 移行コマンドを持ち、Felix 側がリソース定義、ビルドと公開順を管理する。

## Felix Auth で公開クライアントを使う場合

基盤の `felix_idp_issuer` に、同じ環境の認証サーバーの HTTPS オリジンを設定する。基盤作成後に[管理画面でアプリを登録](../README.md#公開クライアントを手動で登録する)し、GitHub Environment（`aws-staging` と `aws-production`）の Variables に公開 ID を `FELIX_IDP_CLIENT_ID` として保存する。GitHub Actions はこの値を `TF_VAR_felix_idp_client_id` でアプリの Terraform へ渡す。アプリ側のリリース用ルートで `variable "felix_idp_client_id" { type = string }` を定義し、アプリモジュールに `felix_idp_client_id = var.felix_idp_client_id` を渡す。

Web の Dockerfile はビルド用ステージで `ARG VITE_FELIX_IDP_CLIENT_ID` と `ARG VITE_FELIX_IDP_ISSUER` を定義する。[イメージ作成処理](../../.github/scripts/aws/images.sh) が環境ごとの公開 ID と発行元だけを渡す。API は実行時に `FELIX_IDP_ISSUER`、`FELIX_IDP_CLIENT_ID`、`APP_ORIGIN` を受け取る。公開 ID や発行元を変更したら Web を再ビルドし、API と一緒に配備する。

以下のサーバーアプリの登録、ID・シークレット設定、`/auth/callback` は `felix_idp_issuer` を省略した従来の OIDC アプリにだけ適用する。

## 基盤を作る

Terraform 1.11 以上、AWS プロバイダー 6.73 以上の 6.x を使う。アプリ側のプロバイダーでリージョンと `allowed_account_ids` を明示する。使っていないホスト名と、その親ドメインを管理する同一アカウントの Route 53 公開ホストゾーンが必要。

```hcl
module "aws" {
  source = "git::https://github.com/felix-platform/felix.git//infra/aws/app/foundation?ref=<commit>"

  name           = "crm"
  environment    = "staging"
  vpc_cidr       = "10.50.0.0/16"
  hostname       = var.hostname
  hosted_zone_id = var.hosted_zone_id
}

output "deployment" {
  value = module.aws.deployment
}
```

`<commit>` はすべてのモジュールと共通ワークフローで同じコミット SHA を指定する。`environment` は `staging` または `production`。IAM ロール名にはアプリ名と環境名を使う。同じ AWS アカウント内に同名の環境を重複して作成しない。

| [基盤](modules/foundation/main.tf) が使うモジュール | 用途 |
| --- | --- |
| [network](modules/network) | 2つの AZ に公開・アプリ・DB サブネットを設置。アプリの外向き通信は NAT Gateway 経由。DB サブネットにはインターネットへの経路を置かない |
| [ingress](modules/ingress) | ACM の DNS 検証、Route 53 の A レコード、HTTPS の ALB、Web への転送とヘルスチェック |
| [postgresql](modules/postgresql) | 非公開の PostgreSQL 17、暗号化済み gp3、ストレージ自動拡張、自動バックアップ、削除保護 |
| [container-registry](modules/container-registry) | タグの上書きを禁止した Web 用とバックエンド用の ECR |
| [secrets](modules/secrets) | Secrets Manager に実行用・移行用の接続 URL とセッション鍵を作成。IdP 用は保存先だけ作成 |
| [ecs](modules/ecs) | クラスター、用途別の実行ロール、CloudWatch Logs（30日保持） |
| [storage](modules/storage) | Worker の成果物を保持する暗号化済み EFS、アクセスポイントと専用のタスクロール |
| [github-actions](modules/github-actions) | `github` を指定した場合に、環境に限定した OIDC デプロイロールを作成 |

本番では RDS を Multi-AZ にし、バックアップを35日保持し、NAT Gateway を各 AZ に1台ずつ配置する。ステージングでは Single-AZ、7日保持、NAT Gateway 1台を使う。DB インスタンスクラスは `postgres_instance_class` で指定する。既定は `db.t4g.micro`。DB と EFS は Terraform の削除保護対象。初回に `worker_enabled = false` を指定すると Worker のサービス、ロール、ログ、EFS を作らない。

## リリースの流れ

1. 顧客の環境ごとに基盤を適用する。`deployment` はリソース ID、ARN、URL などを含む公開処理用の出力。基盤 state には DB パスワードとセッション鍵が入るため、公開ジョブから読み取れない場所に保存する。
2. ECR への push 後、アプリ側の `infra/aws/migration` が [app](app/migration.tf) に `stage = "migration"`、`deployment`、`backend_digest` と `command` を渡す。`module.migration.arn` を `task_definition` として出力する。公開処理は Fargate で1タスクだけ実行し、その ARN と終了コードを照合する。
3. 成功後、`infra/aws/apps` が [app](app/api.tf) に `stage = "apps"`、`deployment`、同じ `backend_digest` と `web_digest` を渡す。`origin` と `services`（サービス名から対象タスク定義 ARN への対応）を出力する。公開処理は稼働数と実際のリビジョンを照合し、旧版へのロールバックも検出する。

どちらも `source = "git::https://github.com/felix-platform/felix.git//infra/aws/app?ref=<commit>"` を使う。`migration` と `apps` は別の state で管理する。

実行時は Web と API を[同じ Fargate タスク](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/fargate-task-networking.html)に配置する。ALB は Web の 8080 番に接続し、Felix Auth では `/auth/health`、従来の OIDC では `/auth/me` に HTTP 200 が返ることを確認する。Web は `/auth` と `/graphql` を同一タスク内の API へ転送する。API は1タスク、本番は2タスクで稼働する。Worker は別のサービスで1タスクを維持し、更新時に旧タスクを先に停止する。

### コンテナの契約

- ルート Dockerfile に `web` と `aws-backend` ターゲットを用意する。バックエンドは Linux AMD64 で、既定コマンドが API を起動する。DB URL は `sslmode=verify-full` と `sslrootcert=/etc/felix/rds.pem` を使う。[RDS の公開 CA バンドル](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/UsingWithRDS.SSL.html)をバックエンドのこのパスに読み取り可能な状態で配置する。
- Web にシークレットを渡さない。API は `APP_ORIGIN` と実行用 `DATABASE_URL` を使う。Felix Auth では `FELIX_IDP_ISSUER` と `FELIX_IDP_CLIENT_ID`、従来の OIDC では `SESSION_SECRET` と `IDP_ISSUER`、`IDP_CLIENT_ID`、`IDP_CLIENT_SECRET` を使う。後者3つの値は公開前に運用担当者が Secrets Manager に登録する。
- 移行タスクには `DATABASE_URL` として `felix_migrator` の URL と、`RUNTIME_DATABASE_URL` として `felix_runtime` 用の URL を渡す。アプリのコマンドでマイグレーション、実行用ログインの作成と権限付与、初期マスターの反映を行う。
- Worker は実行用 `DATABASE_URL` だけを受け取り、`node node_modules/.bin/felix worker` で起動する。成果物の保存先は `worker_output_path`（既定 `/app/apps/api/output`）。EFS アクセスポイントの UID と GID は 1000。

## GitHub Actions

アプリのリポジトリで [aws.yml](../../.github/workflows/aws.yml) を呼ぶ。`application` は基盤の `name` と一致させる。`main` への push は `staging`、`release` への push は `production` だけを更新する。どちらも対象のコミットから Web とバックエンドをビルドし、自環境の ECR に登録してダイジェストを照合する。環境間でイメージをコピーする権限は不要。

```yaml
name: Deploy to AWS
on:
  push:
    branches: [main, release]

permissions: {}

jobs:
  deploy:
    permissions:
      contents: read
      id-token: write
    uses: felix-platform/felix/.github/workflows/aws.yml@<commit>
    with:
      application: crm
      target: ${{ github.ref == 'refs/heads/release' && 'production' || 'staging' }}
```

- GitHub Environments のデプロイ元を `aws-staging` は `main`、`aws-production` は `release` ブランチだけに限定する。環境変数として `AWS_DEPLOYMENT`（`deployment` 出力の JSON）、`AWS_DEPLOY_ROLE_ARN`、`TF_STATE_BUCKET` を設定する。AWS の固定アクセスキーは使わない。
- [github.tf](modules/foundation/github.tf) の `github` に `repository` と `release_bucket` を指定すると既存の GitHub OIDC プロバイダーを使ってロールを作る。`repository` には [OIDC の subject](https://docs.github.com/en/actions/reference/security/oidc) の `repo:` と `:environment:` の間を指定する。アプリの公開ロールは対象環境の ECR だけを使用する。
- ロールは基盤 state と秘密値を直接読めない。タスク定義を変更し移行タスクを起動できるため、リポジトリと Environment の保護、ワークフロー変更のレビューを行う。独自ロールを使う場合は `github` を省略し、[ポリシー](modules/github-actions/main.tf)を参考に権限を設定する。
- [GitHub.com の job コンテキスト](https://docs.github.com/en/actions/reference/workflows-and-actions/contexts#job-context)を使い、共通ワークフローと同じコミットの[スクリプト](../../.github/scripts/aws)を取得する。
- [公開スクリプト](../../.github/scripts/aws/release.sh)は S3 の `release/<アプリ名>/<環境名>/migration.tfstate` と `apps.tfstate` をロックして使う。タスク定義の同一ファミリー内での新リビジョン作成を除き、削除を含む計画で停止する。旧タスク定義は残る。不要な ECR イメージやタスク定義を整理するときは、稼働中と復旧用のリビジョンを確認する。
