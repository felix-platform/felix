# Felix

PostgreSQL と TypeScript を使う業務アプリ向けの SDK です。[顧客管理サンプル](https://github.com/felix-platform/felix-sample-app) で、顧客と請求書の定義から GraphQL API を起動する例を確認できます。

## アプリに導入する

Node.js 22.20 以上を使います。GitHub Releases のビルド済みパッケージを指定してください。

```sh
npm install https://github.com/felix-platform/felix/releases/download/v0.1.0/felix-sdk-0.1.0.tgz
npx felix --help
```

```ts
import { defineConfig } from "@felix/sdk";

export default defineConfig({
  db: {
    dialect: "postgresql",
    schema: ["./src/db/*.ts"],
    out: "./migrations",
    dbCredentials: { url: process.env.DATABASE_URL! },
  },
  auth: { appId: "crm", users: "users", roles: "roles" },
  engine: {
    schema: "crm",
    role: "app_user",
    permissions: ["./src/permissions/**/*.ts"],
    resolvers: ["./src/resolvers/**/*.ts"],
  },
});
```

設定は `felix.config.ts` または `apps/api/felix.config.ts` に置きます。別の場所は `--config` で指定できます。設定ファイルのディレクトリから上に向かって最初の `.env` を読み込みます。環境変数が優先されます。

| コマンド | 処理 |
| --- | --- |
| `felix generate --name initial` | Drizzle Kit で移行 SQL を生成 |
| `felix migrate` | SQL を適用。worker 設定があれば DBOS を初期化し、engine.role にキュー登録用の権限を付与 |
| `felix start` | OIDC 認証と GraphQL API を起動 |
| `felix worker` | Workflow と Schedule を読み込み、DBOS Worker を起動 |
| `felix export-schema` | webDir に schema.graphql を出力（既定は設定ファイルから見た ../web） |
| `felix codegen` | スキーマ出力後に webDir の codegen.ts で GraphQL Code Generator を実行 |

移行にはアプリ側に `drizzle-kit`、型生成には Web 側に `@graphql-codegen/cli` が必要です。認証には [Felix IdP](https://github.com/felix-platform/felix-idp) などの OIDC プロバイダーを使います。[設定例と必要な環境変数](https://github.com/felix-platform/felix-sample-app#felix-idp-の接続設定) を参照してください。

## SDK の開発

3つのモジュールをまとめて `@felix/sdk` として配布します。アプリからは `defineConfig`、`definePermissions`、`transactionDb` をインポートできます。

### ディレクトリ構成と各ファイルの役割

```text
packages/
├── sdk/
│   ├── index.ts                    # defineConfig の設定に従い、認証・API・Worker を組み立てる
│   ├── cli.ts                      # felix コマンドで設定を読み、起動・移行・型生成を実行する
│   ├── dbos.ts                     # DBOS の管理テーブルを初期化し、キュー登録用の権限を付与する
│   ├── grafastContext.ts           # GraphQL の実行コンテキストに DBOS クライアントの型を追加する
│   ├── moduleDiscovery.ts          # 設定のパスパターンに一致するファイルを重複なく列挙する
│   ├── permissions.ts              # 共通の権限定義から RLS ポリシーと操作可否の判定条件を作る
│   ├── tableRegistry.ts            # Drizzle のテーブルを収集し、認証用テーブルの必須列と型を検証する
│   └── worker.ts                   # Workflow と Schedule を読み込み、DBOS Worker を起動・停止する
├── engine/
│   ├── index.ts                    # PostGraphile を初期化し、RLS 用にユーザー ID とロールを PostgreSQL に渡す
│   ├── httpServer.ts               # Hono に認証と GraphQL のルートを登録し、リクエストの送信元を検証する
│   ├── schemaExporter.ts           # GraphQL スキーマをファイルに書き出す
│   ├── transactionDb.ts            # PostGraphile と同じトランザクションで Drizzle を使えるようにする
│   └── viewerPermissionsPlugin.ts  # 操作可否を返す viewerCanXXX フィールドを GraphQL に追加する
└── auth/
    ├── index.ts                    # ログイン・コールバック・ユーザー取得・ログアウトとセッション確認を処理する
    ├── oidc.ts                     # 接続先を検証し、IdP と通信する OIDC クライアントを作る
    └── tokens.ts                   # セッション JWT の署名・検証とログイン中の一時データの暗号化・復号を行う
```

### ビルドと配布

```sh
npm ci
npm run lint
npm run build
npm pack
```

リリース時は package.json とロックファイルのバージョンを更新し、対応する Git タグの GitHub Release に npm pack の成果物を添付します。
