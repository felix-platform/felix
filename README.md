# Felix

Felix は PostgreSQL と TypeScript を使う業務アプリ向けの SDK です。このリポジトリには `@felix/sdk` と、アプリや認証サーバーを配備する共通の Terraform モジュール・GitHub Actions が含まれます。

ログインは環境ごとに共有する **Felix Auth** が担当します。各アプリは自分の DB で利用者の有効状態とロールを管理します。[顧客管理サンプル](https://github.com/felix-platform/felix-sample-app) では、このロールを使って顧客・請求書の閲覧や承認を制御します。

## クラウドへのデプロイ

アプリは Web・API・Worker・DB 移行ジョブをコンテナで動かし、PostgreSQL 17 はクラウドのマネージドサービスを使います。

| 共通 Terraform モジュール | アプリ | データベース | 公開ワークフロー |
| --- | --- | --- | --- |
| [Azure](infra/azure) | Azure Container Apps | Azure Database for PostgreSQL Flexible Server | [azure.yml](.github/workflows/azure.yml) |
| [AWS](infra/aws) | Amazon ECS on Fargate | Amazon RDS for PostgreSQL | [aws.yml](.github/workflows/aws.yml) |

アプリのリポジトリから対象クラウドのモジュールを呼び出します。初回は環境ごとに基盤を作ります。以後は `main` への push でステージング、`release` への push で本番だけを更新します。どちらも同じワークフローで、対象のコミットから Web とバックエンドをビルドし、DB 移行の成功後にアプリを更新します。ステージングと本番は DB、シークレット、Terraform state を分離します。

### Felix Auth の配備

認証サーバーと管理画面は別リポジトリ `felix-auth` で開発し、1つの Docker イメージとして非公開 GHCR に配布します。運用リポジトリから [auth.yml](.github/workflows/auth.yml) を呼び出し、`image` に `ghcr.io/felix-platform/felix-auth@sha256:…` を指定します。ステージングで確認したものと同じダイジェストを本番に使います。

- [Azure・AWS に新規構築する場合](infra/auth) は、環境ごとに専用の PostgreSQL と認証サーバーを用意し、移行ジョブの成功後にサーバーを更新します。
- [既存の Azure Container App を更新する場合](infra/auth/azure/existing) は、`existing_azure: true` を指定します。既存の URL と DB を維持します。DB 移行は自動実行されないため、スキーマ変更があるときは配備前に移行を済ませます。

公開クライアントやステージングの宛先限定メール OTP を使う場合は、これらに対応した **Felix Auth v1.1.0 以降** のダイジェストを明示してください。`auth.yml` の既定値は v1.0.0 です。

## Felix Auth への接続方式

ローカル・ステージング・本番の各環境で、管理者が Felix Auth の「アプリケーション」からアプリを手動登録します。使う SDK に合わせて接続方式と戻り先を選びます。

| 利用例 | 管理画面で選ぶ方式 | 登録する戻り先の例 | 設定先 |
| --- | --- | --- | --- |
| SDK v0.28.0（`provider: "oidc"`） | サーバーアプリ（シークレットあり） | `https://app.example.org/auth/callback` | API に発行元・クライアント ID・シークレットを設定 |
| [顧客管理サンプル](https://github.com/felix-platform/felix-sample-app#felix-auth-の接続設定)（`provider: "felix"`） | Felix SDK（公開クライアント） | `https://crm.example.org/` | Web と API に同じ発行元・公開クライアント ID を設定。シークレットは不要 |

顧客管理サンプルの Web と API は、[リリース前の SDK v0.29.0](https://github.com/felix-platform/felix/commit/3fca7bc231672d9f8881182e00190eb2ebc3fa77) の特定コミットを使います。Web はビルド時に `VITE_FELIX_IDP_ISSUER` と `VITE_FELIX_IDP_CLIENT_ID` を読み、API は起動時に `FELIX_IDP_ISSUER`、`FELIX_IDP_CLIENT_ID`、`APP_ORIGIN` を読みます。`npm run dev` や配備時にアプリは自動登録されません。

次の導入例で使う [SDK v0.28.0](https://github.com/felix-platform/felix/releases/tag/v0.28.0) の [OIDC クライアント](packages/auth/oidc.ts) は `APP_ORIGIN` に `/auth/callback` を付けた URL を使います。上の例では `APP_ORIGIN=https://app.example.org` です。API の環境変数は次のように設定します。

- 管理画面でコピーした `FELIX_IDP_ISSUER`、`FELIX_IDP_CLIENT_ID`、`FELIX_IDP_CLIENT_SECRET` は、順に `IDP_ISSUER`、`IDP_CLIENT_ID`、`IDP_CLIENT_SECRET` に読み替えます。
- `SESSION_SECRET` はアプリ側で生成したランダムな32バイトを64桁の16進数で指定します。シークレットは Web に渡しません。

## アプリに導入する

Node.js 22.20 以上を使います。以下は従来の OIDC 設定を使う配布済みの v0.28.0 の例です。Felix Auth で公開クライアントを手動登録するには、[v0.29.0 の導入手順](#felix-auth-にアプリを登録する)を参照してください。

```sh
npm install https://github.com/felix-platform/felix/releases/download/v0.28.0/felix-sdk-0.28.0.tgz
npx felix --help
```

```ts
import { defineConfig } from "@felix/sdk";
import { pgSchema } from "drizzle-orm/pg-core";

export const db = pgSchema("crm");

export default defineConfig({
  name: "crm",
  db: {
    dialect: "postgresql",
    schema: ["./felix.config.ts", "./src/db/schema/*.ts"],
    out: "./migrations",
    dbCredentials: { url: process.env.DATABASE_URL! },
  },
  auth: {
    provider: "oidc",
    userProfile: {
      table: "users",
      usernameField: "email",
      active: "active",
      role: { via: "roleId", field: "roles.code" },
    },
  },
  graphql: {
    schema: db.schemaName,
    dbRole: "app_user",
    expose: ["customers", "invoices"],
    resolvers: ["./src/resolvers/**/*.ts"],
  },
  worker: {
    workflows: ["./src/workflows/**/*.ts"],
    schedules: ["./src/schedules/**/*.ts"],
  },
  server: { port: 4080 },
});
```

設定は `felix.config.ts` または `apps/api/felix.config.ts` に置きます。別の場所は `--config` で指定できます。設定ファイルのディレクトリから上に向かって最初の `.env` を読み込みます。環境変数が優先されます。

### アプリの設定

- `name` はアプリ名です。`crm` の場合、Worker 名は `crm-worker` になります。`"felix"` では発行元ごとにアプリ名を一意にし、`"oidc"` では Cookie と JWT をアプリ名で区別します。
- `auth.provider` は `"oidc"` と `"felix"` に対応します。`userProfile.table` は PostgreSQL のテーブル名です。`usernameField` は確認済みメールを保存する Drizzle のプロパティ名で、`active` は有効状態のプロパティ名です。メール列には一意制約と NOT NULL、`id` と `name` には NOT NULL の文字列列が必要です。
- `role.via` は利用者からロールへの単一列の外部キーです。`role.field` には参照先のテーブル名と Drizzle の列名を `roles.code` の形式で指定します。API はリクエスト時、Worker はユーザーとして処理するときに有効状態と最新のロールを確認します。
- `graphql.expose` には、自動 CRUD の対象にする `graphql.schema` 内の物理テーブル名を列挙します。API とスキーマ出力の両方に適用します。空配列なら対象は0件です。指定漏れや重複はエラーになり、Drizzle の定義や移行済み DB にないテーブルも公開できません。
- 公開したテーブル間で関連フィールドを生成します。参照先を公開しなくても、公開元の外部キー列は残ります。カスタム Resolver や Worker の DB 操作は `graphql.dbRole` の権限と RLS で制御してください。`expose` は DB の権限を変更しません。

**v0.19 からの移行**　従来の `auth.appId` と同じ値を `name` に設定し、`auth.users` と `auth.roles` の代わりに上の `userProfile` で対応関係を指定します。`engine` は `graphql`、`engine.role` は `graphql.dbRole` に変更し、`expose` を追加して `worker.name` を削除します。旧 Worker 名が `<name>-worker` と異なる場合は、切り替え前に実行中のジョブを確認してください。`config.authTables()` を使ったスクリプトは `users.table` と `roles.table` で Drizzle のテーブルを参照できます。

### Felix Auth にアプリを登録する

`provider: "oidc"` では従来どおり `APP_ORIGIN`、`IDP_ISSUER`、`IDP_CLIENT_ID`、`IDP_CLIENT_SECRET`、`SESSION_SECRET` を設定します。

SDK v0.29.0 とアプリ登録に対応した Felix Auth を使います。リリース前はこのリポジトリで `npm ci` と `npm pack` を実行し、生成した `felix-sdk-0.29.0.tgz` をアプリで `npm install` してください。上の `auth` で `userProfile` はそのままにし、接続設定を次のように変更します。

```ts
auth: {
  provider: "felix",
  userProfile: {
    table: "users",
    usernameField: "email",
    active: "active",
    role: { via: "roleId", field: "roles.code" },
  },
},
```

アプリの `package.json` に `"dev": "felix dev"` を設定し、Vite の `/auth` と `/graphql` を `http://127.0.0.1:4080` に転送します。ポートを変える場合は `API_PORT` を使ってください。

ローカル、ステージング、本番の各環境で管理者が一度だけアプリを登録します。ユーザーやロールはアプリ側で別途設定してください。

1. 対象環境の Felix Auth 管理画面から「アプリケーション」→「アプリケーションを作成」を開き、「Felix SDK（公開クライアント）」を選択します。
2. 任意の表示名と、そのアプリのトップページの URL を1件指定し、「作成」を押します。戻り先は `APP_ORIGIN` 直下の `/` です。認証サーバーとアプリには別のホスト名を使います。
3. 公開 ID と発行元を Web と API の両方に設定します。ローカルで Felix Auth を `ORIGIN=http://localhost:4318` で起動する場合の例です。管理画面の「.env をコピー」でアプリ側に貼り付けられます。

```dotenv
VITE_FELIX_IDP_ISSUER=http://localhost:4318
VITE_FELIX_IDP_CLIENT_ID=<管理画面の公開クライアントID>
FELIX_IDP_ISSUER=http://localhost:4318
FELIX_IDP_CLIENT_ID=<管理画面の公開クライアントID>
APP_ORIGIN=http://127.0.0.1:5173
```

ローカルは DB の初期化後に `npm run dev` を実行します。Web は起動・ビルド時に `VITE_FELIX_IDP_*` の2項目を読み、API は起動時に `FELIX_IDP_*` でトークンの検証先と対象アプリを決めます。DB 移行に ID は不要です。クラウドでは [Azure](infra/azure) または [AWS](infra/aws) の基盤で `felix_idp_issuer` を指定し、対象の [GitHub Environment に公開 ID を設定](infra/auth/README.md#公開クライアントを手動で登録する)します。

起動と配備は認証 DB へアプリを登録しません。URL を変更するときは管理画面で登録済みのアプリを編集します。ID は変わりません。

#### フロントでログインする

```ts
import { createAuthClient } from "@felix/sdk/browser";

const auth = createAuthClient({
  clientId: import.meta.env.VITE_FELIX_IDP_CLIENT_ID,
  issuer: import.meta.env.VITE_FELIX_IDP_ISSUER,
  onSessionChange: () => location.reload(), // 別タブでログイン・ログアウトした場合
});

await auth.handleCallback(); // ルーターの起動前に認可コードを交換
const res = await auth.fetch("/auth/me");
```

ブラウザの SDK は Web に埋め込んだ公開 ID と発行元を直接使います。公開するのはこの2項目だけです。値を変更したら対象の環境に再配備し、Web を再ビルドします。

ログインボタンから `auth.login()`、ログアウト時に `auth.logout()` を呼び出します。GraphQL の POST にも `auth.fetch` を使います。SDK は認可コードと PKCE、DPoP を使い、ブラウザの IndexedDB に鍵とトークンを保存し、有効期限が近づくと更新します。アプリで `client_secret` や `SESSION_SECRET` を用意する必要はありません。

API はリクエストごとに Felix Auth にトークンと DPoP 証明の検証を依頼し、確認済みメールを使ってアプリの DB から有効ユーザーと現在のロールを取得します。未認証は 401、利用登録がない場合は 403、認証サーバーに接続できない場合は 503 を返します。

### CLI コマンド

| コマンド | 処理 |
| --- | --- |
| `felix generate --name initial` | Drizzle Kit で移行 SQL を生成 |
| `felix migrate` | SQL を適用。worker 設定があれば DBOS を初期化し、graphql.dbRole にキュー登録用の権限を付与 |
| `felix user create --email admin@example.com --role ADMIN` | アプリの DB にメールとロールを事前登録 |
| `felix dev` | 登録済みの設定で API と Vite を起動 |
| `felix build` | 認証への接続を行わず Vite でビルド |
| `felix start` | 認証ミドルウェアと GraphQL API を起動 |
| `felix worker` | Workflow と Schedule を読み込み、DBOS Worker を起動 |
| `felix export-schema` | PostGraphile の `exportSchemaSDLPath` で `webDir/schema.graphql` に出力（既定は設定ファイルから見た `../web`） |
| `felix codegen` | スキーマ出力後に webDir の codegen.ts で GraphQL Code Generator を実行 |

移行にはアプリ側に `drizzle-kit`、型生成には Web 側に `@graphql-codegen/cli` が必要です。

## CLI でユーザーを事前登録する

最初の管理者も、DB に書き込める運用者がアプリのルートで登録できます。マイグレーションを適用し、対象のロールを用意してから実行します。API と Worker の起動や、アプリへのログインは不要です。

```sh
npx felix user create --email admin@example.com --role ADMIN
npx felix user create --email staff@example.com --name "佐藤 花子" --role MEMBER
```

CLI は `felix.config.ts` の DB 接続設定と `auth.userProfile` を使い、アプリの DB にだけユーザーを登録します。Felix Auth への接続設定は不要で、招待メールも送信しません。別の設定ファイルを指定するには `--config path` を使います。

- メールの前後の空白を除き、小文字で保存します。`--name` を省略するとそのアドレスが表示名になります。
- `--role` は既存のロール 1 件に一致する必要があります。メールが登録済みなら、無効なユーザーも含めてエラーとなり、既存の行を変更しません。テーブルに追加の必須列がある場合は既定値を設定してください。
- ログイン前に Felix Auth の「ユーザー」とアプリの DB に同じメールアドレスを登録します。アプリの管理者ロールを付けても、Felix Auth の管理権限は付与されません。

### メール照合と v0.27 からの移行

`auth.userProfile.identity` を `usernameField: "email"` に置き換え、ユーザーのメール列を用意します。旧ユーザーには本人の確認が取れたアドレスを設定し、既存 ID・ロール・担当データを維持してください。`--subject` は廃止しました。[サンプルの移行手順](https://github.com/felix-platform/felix-sample-app#初期化と既存dbの扱い)も参照してください。

`provider: "oidc"` のセッションには次の規則が適用されます。

1. SDK は `openid email` を要求し、ID トークンの署名、発行元、宛先、期限、nonce、`sub` を検証します。信頼する IdP による `email_verified: true` と有効な `email` が必要です。
2. ログインごとに正規化したメールで照合します。該当する有効ユーザーが 1 件で、ロールがある場合にだけ、アプリのユーザー ID でセッションを発行します。IdP のアカウント ID は照合に使いません。
3. 署名済みセッションにはメールとの紐付けを検証する HMAC が入ります。旧版のセッションは再ログインが必要です。登録メールの変更や無効化は次の API リクエストから反映されます。

同じメールを確認済みとして返す複数のアカウントは、同じアプリユーザーとして扱われます。アドレスの再割り当て前に、旧ユーザーを無効化して担当データと権限を見直してください。

## 任意のログイン処理を追加する

既定では、あらかじめ登録した有効なユーザーだけがログインできます。`provider: "oidc"` のアプリで `auth.hooks.beforeLogin` を指定すると、OIDC の ID トークンを検証後、ユーザーを照合する前に処理を追加できます。フックはログインのたびに実行されます。セッションの確認や GraphQL のリクエストでは実行されません。

1. `claims` には検証済みの ID トークンの内容が入り、`email` は正規化済みです。メールが未確認の場合はフックを実行しません。
2. `db` はサーバーの DB 接続ロールで実行する Drizzle トランザクションです。この時点ではログインユーザーの RLS は適用されません。`tables` から `userProfile` に対応する `users`、`roles`、列名の設定 `profile` を参照できます。
3. フックが例外を投げると書き込みをロールバックし、詳細を伏せて HTTP 403 を返します。正常終了後に確認済みメールでユーザーを照合します。

[顧客管理サンプル](https://github.com/felix-platform/felix-sample-app/blob/main/apps/api/felix.config.ts) はフックを省略し、CLI で事前登録したユーザーだけにログインを許可します。

## テーブルと同じファイルで権限を定義する

`db.schema` に含まれるファイルに `definePermissions` を書きます。SDK はポリシーを付けた Drizzle テーブルから物理テーブル名を取得するため、`definePermissions` の `table` は省略できます。

`rules` は `sql` と `user` を受け取ります。対象行の列は `customers.owner` のように Drizzle のテーブルから直接参照できます。SDK はテーブルの初期化後に `rules` を評価するので、同じファイル内で後から定義するテーブルも参照できます。

```ts
import { definePermissions } from "@felix/sdk";
import { text, uuid } from "drizzle-orm/pg-core";
import { db } from "../../../felix.config.ts";

const permissions = definePermissions({
  rules({ sql, user }) {
    const own = sql`${customers.owner} = ${user.id}`;
    return {
      scope: { name: "own_customers", using: own },
      delete: { name: "delete_own", using: own },
    };
  },
});

export const customers = db.table(
  "customers",
  { id: uuid().primaryKey(), owner: text().notNull() },
  permissions.policies,
);
```

- 権限だけを追加する場合は、上の例のように `permissions.policies` をコールバックとして渡します。インデックスや制約と併用する場合は、追加設定の配列に `...permissions.policies()` を含めます。
- Drizzle Kit はこの設定から RLS の移行 SQL を作ります。条件を変更したら `felix generate` で差分を確認し、`felix migrate` で適用します。
- API 起動時とスキーマ出力時に SDK がテーブルに付いた権限を検出します。例では `graphql.expose` に含めた `customers` に `viewerCanDelete` が追加されます。`update` からは `viewerCanUpdate`、`update.actions.Approve` からは `viewerCanApprove` が生成されます。
- `table` を明示した場合は、Drizzle の物理テーブル名と一致するか確認します。名前の不一致や、同じテーブルに別々の権限定義を付けた場合はエラーになります。通常の `pgPolicy` も併用できます。
- テーブルにポリシーを付けずに `graphql.permissions` から権限定義だけを読み込む場合は、`table` に対象の物理テーブル名を指定してください。

### 権限ルールから別のテーブルを参照する

`rules` の `sql` に Drizzle のテーブル（`PgTable`）と列（`PgColumn`）を直接渡せます。例えば [請求書](https://github.com/felix-platform/felix-sample-app/blob/main/apps/api/src/db/schema/invoices.ts) の参照範囲を、実行ユーザーが閲覧できる顧客に限定する場合は、次のように記述します。

```ts
import { definePermissions } from "@felix/sdk";
import { uuid } from "drizzle-orm/pg-core";
import { db } from "../../../felix.config.ts";
import { customers } from "./customers.ts";

const permissions = definePermissions({
  rules: ({ sql }) => ({
    scope: {
      name: "own_invoices",
      using: sql`exists (select 1 from ${customers} where ${customers.id} = ${invoices.customerId})`,
    },
  }),
});

export const invoices = db.table(
  "invoices",
  {
    id: uuid().primaryKey(),
    customerId: uuid("customer_id").notNull().references(() => customers.id),
  },
  permissions.policies,
);
```

RLS では `${customers.id}` が `"crm"."customers"."id"` に、`${invoices.customerId}` が `"crm"."invoices"."customer_id"` に展開されます。`viewerCan...` の条件では、対象行の列に GraphQL のクエリが使うテーブルの別名が付きます。参照先には実行ロールの SELECT 権限が必要で、参照先の RLS も適用されます。既存の SQL を置き換えたら、`felix generate` でポリシー差分を確認してください。

## Drizzle の列から GraphQL の型を取得する

`defineQuery` と `defineMutation` の `input`・`returns` に Drizzle の列を直接指定できます。たとえば `input: { rowId: invoices.id }` では、GraphQL の項目名は `rowId`、型は列定義から取得した `UUID!` になります。オブジェクトのほか、`returns: invoices.amount` や `returns: [invoices.amount]` のように単一の値や配列にも使えます。

| Drizzle の列 | GraphQL の型 |
|---|---|
| `uuid` | `UUID` |
| `text`、`varchar`、`char` | `String` |
| `integer`、`smallint`、`serial`、`smallserial` | `Int` |
| `real`、`doublePrecision` | `Float` |
| `boolean` | `Boolean` |
| `date` | `Date` |
| `timestamp` | `String` |

- `NOT NULL` の列には、既定値があっても `!` が付きます。`nullable(invoices.id)` は元の列を変えずに `"UUID"` を返します。`nullable("UUID!")` も同じ結果です。すでに任意の型ならそのまま返します。
- 型を取得しても値は変換されません。`timestamp` を `Date` オブジェクトで取得した場合は、[請求書承認の例](https://github.com/felix-platform/felix-sample-app/blob/main/apps/api/src/resolvers/approveInvoice.ts) のように `toISOString()` で返します。
- `jsonb` など未対応の列があっても、ほかの列は利用できます。未対応の列を参照すると TypeScript で検出でき、実行時にもエラーになります。計算結果や成否など、列に対応しない項目は型を直接指定します。

## 業務用の Query を追加する

テーブルの取得や関連の参照には PostGraphile が生成する Query を使えます。集計などの読み取り処理は `graphql.resolvers` に含まれるファイルで `defineQuery` を default export します。たとえば顧客別の請求件数と合計金額を返す場合は、`apps/api/src/resolvers/invoiceStats.ts` を追加します。

```ts
import { defineQuery, nullable } from "@felix/sdk";
import { count, eq, sum } from "drizzle-orm";
import { customers } from "../db/customers.ts";
import { invoices } from "../db/invoices.ts";

export default defineQuery({
  name: "invoiceStats",
  table: "customers",
  input: { customerId: nullable(customers.id) },
  returns: [
    {
      customerId: customers.id,
      invoiceCount: "Int!",
      totalYen: "String!",
    },
  ],
  async resolve({ customerId }, { db }) {
    const rows = await db
      .select({
        customerId: customers.id,
        invoiceCount: count(invoices.id),
        totalYen: sum(invoices.amount),
      })
      .from(customers)
      .leftJoin(invoices, eq(invoices.customerId, customers.id))
      .where(customerId == null ? undefined : eq(customers.id, customerId))
      .groupBy(customers.id);

    return rows.map((row) => ({ ...row, totalYen: row.totalYen ?? "0" }));
  },
});
```

集計式は Drizzle の `select` に書き、集計結果の GraphQL 型は `returns` で指定します。`customerId` のような列には Drizzle の列定義をそのまま使えます。

請求書がない顧客では `count(invoices.id)` が 0、`sum(invoices.amount)` が `null` になります。上の例では合計を `"0"` に置き換えて返すため、`totalYen` は `"String!"` です。承認状態ごとの内訳も返す場合は、[顧客管理サンプルの invoiceStats.ts](https://github.com/felix-platform/felix-sample-app/blob/main/apps/api/src/resolvers/invoiceStats.ts) を参照してください。

全項目が任意の場合、一覧では `input` を省略できます。詳細では同じ Query に顧客 ID を渡します。`felix codegen` で以下の操作からクライアントの型を生成できます。

```graphql
query AllInvoiceStats {
  invoiceStats {
    customerId
    invoiceCount
    totalYen
  }
}

query CustomerInvoiceStats($customerId: UUID!) {
  invoiceStats(input: { customerId: $customerId }) {
    invoiceCount
    totalYen
  }
}
```

- `table` は PostGraphile の接続に使うリソース名です。認証済みの `ctx.user.id` と `ctx.user.role` が RLS に適用されます。上の例では請求書のない顧客も 0 件、金額 `"0"` で返します。閲覧できない顧客は結果に含めません。
- `defineQuery` に `input` を定義しない場合、GraphQL に引数は生成されません。定義した場合は Query 名の先頭を大文字にして `Input` を付けた入力型が生成されます。
- 全項目が任意なら、呼び出し時に `input` を省略するか `null` を指定すると、`resolve` は空オブジェクトを受け取ります。`input: {}` も使えます。
- 必須項目（`"UUID!"` など）が1つでもあれば `input` 自体も必須です。末尾に `!` のない項目は引き続き省略または `null` を指定できます。
- `returns` は単一の値（`"Int!"`）、フラットなオブジェクト、またはそれらの一覧（上の例では `[InvoiceStatsResult!]!`）を指定できます。オブジェクトと一覧は非 null です。フィールドのスカラー型は Mutation と共通です。
- Query では PostGraphile の接続を読み取り専用に設定し、`drizzle(client.rawClient)` を `ctx.db` に渡します。型として公開するのは `select`、`selectDistinct`、`selectDistinctOn` です。更新や `ctx.enqueue` は Mutation で行います。

## 業務用の Mutation を追加する

`graphql.resolvers` に含まれるファイルで `defineMutation` を default export します。以下は顧客の連絡先を更新する例です。

```ts
import { defineMutation, nullable } from "@felix/sdk";
import { eq } from "drizzle-orm";
import { customers } from "../db/customers.ts";

export default defineMutation({
  name: "changeContact",
  table: "customers",
  input: { id: customers.id, contact: customers.contact },
  returns: { changed: "Boolean!", rowId: nullable(customers.id) },
  onForbidden: () => ({ changed: false, rowId: null }),
  async resolve(input, ctx) {
    const [row] = await ctx.db
      .update(customers)
      .set({ contact: input.contact })
      .where(eq(customers.id, input.id))
      .returning({ id: customers.id });
    return { changed: !!row, rowId: row?.id ?? null };
  },
});
```

この例では SDK が `ChangeContactResult` を生成します。呼び出す側で必要な項目を選択します。

```graphql
mutation ChangeContact($input: ChangeContactInput!) {
  changeContact(input: $input) {
    changed
    rowId
  }
}
```

`returns` は `defineQuery` と同じ書き方です。`resolve` と `onForbidden` の戻り値は、どちらも `returns` の定義に従って TypeScript が検査します。

| 返すデータ | `returns` の例 | 生成される GraphQL 型 |
|---|---|---|
| 成否 | `"Boolean!"` | `Boolean!` |
| 更新結果 | `{ changed: "Boolean!", rowId: "UUID" }` | `ChangeContactResult!` |
| ID の配列 | `["UUID!"]` | `[UUID!]!` |
| 更新結果の配列 | `[{ rowId: "UUID!", contact: "String!" }]` | `[ReplaceContactsResult!]!` |

複数の行を更新する場合は、次のように Drizzle の `returning` の結果をそのまま返せます。対象がなければ空配列になります。

```ts
import { defineMutation } from "@felix/sdk";
import { eq } from "drizzle-orm";
import { customers } from "../db/customers.ts";

export default defineMutation({
  name: "replaceContacts",
  table: "customers",
  input: { from: "String!", to: "String!" },
  returns: [{ rowId: "UUID!", contact: "String!" }],
  async resolve({ from, to }, { db }) {
    return db
      .update(customers)
      .set({ contact: to })
      .where(eq(customers.contact, from))
      .returning({ rowId: customers.id, contact: customers.contact });
  },
});
```

オブジェクトの各項目にはスカラー型を指定します。オブジェクトと配列自体は非 null です。`["String"]` は要素に `null` を許し、`["String!"]` は許しません。Mutation の `input` 引数は必須です。

`table` は PostGraphile の接続を選ぶためのリソース名です。操作の可否は PostgreSQL の権限と RLS が判定します。`input` から GraphQL の入力型と引数の TypeScript 型が決まります。入出力には String、UUID、Date、Int、Float、Boolean と、その末尾に `!` を付けた必須型を使えます。

- Mutation では PostGraphile の `withTransaction` 内で `drizzle(tx.rawClient)` を `ctx.db` に渡します。トランザクションの開始と終了は PostGraphile が管理するため、Resolver では `ctx.db.transaction()` を呼びません。
- `ctx.user.id` と `ctx.user.role` は RLS に渡したログインユーザーの情報です。
- `await ctx.enqueue(workflow, ...引数)` は同じ接続で DBOS にジョブを登録します。[請求書承認の実装](https://github.com/felix-platform/felix-sample-app/blob/main/apps/api/src/resolvers/approveInvoice.ts) を参照してください。

正常に戻るとコミットします。`false` を返してもロールバックにはなりません。更新を取り消す場合は例外を送出してください。`onForbidden` は権限エラー（SQLSTATE 42501）によるロールバック後に呼ばれます。省略するとエラーをそのまま伝えます。

## Workflow と Schedule

`worker.workflows` に含まれるファイルで処理を定義します。Resolver から同じ定義を import し、`ctx.enqueue(workflow, ...args)` に渡します。引数は `run` から推論され、`workflow.name` と `workflow.queue` は登録時に SDK が読み取ります。重複を防ぐ場合は `workflowId` に引数から実行 ID を返す関数を指定します。DBOS への登録は Worker 起動時に行うため、外部接続などの初期化はモジュール直下で行わず、実行時に行います。

```ts
import { defineWorkflow } from "@felix/sdk";
import { summarize } from "./steps/summarize.ts";

export const dailyReport = defineWorkflow({
  name: "dailyReport",
  queue: "reports",
  async run(ctx, scheduledAt: Date) {
    await ctx.step("summarize", () => summarize(scheduledAt), { maxAttempts: 3 });
  },
});
```

`ctx.step` の試行回数は既定で1回です。再試行する処理は同じ入力で複数回実行しても安全にしてください。子 Workflow は戻り値の関数を直接呼び出せます。

Worker に `IDP_ISSUER` は不要です。API は従来どおり発行元を照合します。`ctx.activeUserIds()` は発行元を問わず、設定したテーブル内で有効かつロールがある全ユーザーの ID を返します。`ctx.asUser` は実行時にユーザーとロールを照合し、`graphql.dbRole` で RLS を適用します。どちらも独立したステップなので `ctx.step` で囲む必要はありません。完了済みステップの復旧時は保存した結果を使います。

```ts
export const invoiceReport = defineWorkflow({
  name: "invoiceReport",
  queue: "reports",
  async run(ctx, userId: string) {
    return ctx.asUser(userId, summarize, { name: "summarizeInvoices", maxAttempts: 3 });
  },
});
```

`summarize` は読み取り専用の Drizzle トランザクションを受け取ります。ユーザー ID には認証済みの `ctx.user.id` や `ctx.activeUserIds()` の結果を使い、外部入力をそのまま渡さないでください。

v0.6.0 では Workflow の設定を `name` と `queue` に統一しました。単独の `queueName` や `registerSchedules` の export は廃止しました。Schedule は `defineSchedule` を default export します。

`worker.schedules` に含まれるファイルでは次のように登録します。Worker 起動時に対象 Workflow のキューが使われます。

```ts
import { defineSchedule } from "@felix/sdk";
import { dailyReport } from "../workflows/dailyReport.ts";

export default defineSchedule({
  name: "daily-invoices",
  cron: "0 9 * * *",
  timezone: "Asia/Tokyo",
  workflow: dailyReport,
});
```

## SDK の開発

3つのモジュールをまとめて `@felix/sdk` として配布します。アプリからは `defineConfig`、`definePermissions`、`defineQuery`、`defineMutation`、`defineWorkflow`、`defineSchedule`、`nullable` をインポートできます。Query と Mutation の Resolver では、SDK が用意する `ctx.db` で Drizzle を使えます。

### ディレクトリ構成と各ファイルの役割

```text
packages/
├── sdk/
│   ├── index.ts                    # 認証・API・Worker を組み立て、API の DBOSClient を作成・破棄する
│   ├── cli.ts                      # felix コマンドで設定を読み、起動・移行・型生成を実行する
│   ├── dbos.ts                     # DBOS の管理テーブルを初期化し、キュー登録権限と ctx.dbos の型を定義する
│   ├── createUser.ts               # アプリの DB にメールと既存ロールを持つユーザーを登録する
│   ├── databaseAuth.ts             # beforeLogin に DB を渡し、有効ユーザーとロールを照合する
│   ├── loadEngine.ts               # Resolver の読み込みとテーブルの権限検出を行い、エンジンの設定を組み立てる
│   ├── workerDb.ts                 # Worker の DB 接続を管理し、読み取り専用トランザクションで RLS を適用する
│   ├── moduleDiscovery.ts          # 設定のパスパターンに一致するファイルを重複なく列挙する
│   ├── resolver.ts                 # Query と Mutation の GraphQL 入出力型と実行ユーザーの取得を共通化する
│   ├── fields.ts                   # Drizzle の列から GraphQL の型を取得し、nullable で必須指定を外す
│   ├── query.ts                    # 読み取り専用の Query と返却型を登録する
│   ├── mutation.ts                 # Mutation を登録し、同じトランザクションの db・user・enqueue を渡す
│   ├── permissions.ts              # RLS ポリシーを生成し、テーブルに付いた定義から操作可否を判定する
│   ├── tableRegistry.ts            # Drizzle のテーブルを収集し、認証列とロールの外部キーを解決する
│   ├── workflow.ts                 # Workflow の登録、ステップの実行と再試行を管理する
│   ├── schedule.ts                 # 定期実行の時刻と対象 Workflow を登録する
│   └── worker.ts                   # Workflow と Schedule を読み込み、DBOS Worker を起動・停止する
├── engine/
│   ├── index.ts                    # PostGraphile のスキーマ出力を設定し、RLS 用にユーザー ID とロールを渡す
│   ├── exposedTablesPlugin.ts      # graphql.expose にないテーブルを PostGraphile の自動生成から外す
│   ├── httpServer.ts               # Hono に認証と GraphQL のルートを登録し、リクエストの送信元を検証する
│   └── viewerPermissionsPlugin.ts  # 操作可否を返す viewerCanXXX フィールドを GraphQL に追加する
├── browser/
│   └── index.ts                    # ブラウザのログイン、トークン更新、API 呼び出しとログアウトを行う
└── auth/
    ├── index.ts                    # ログイン・コールバック・ユーザー取得・ログアウトとセッション確認を処理する
    ├── email.ts                    # CLI とログインでメールアドレスを検証し、表記をそろえる
    ├── felix.ts                    # Felix Auth の公開 ID と両方の URL を検証する
    ├── resource.ts                 # トークンと DPoP 証明を Felix Auth に照会し、利用者を特定する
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

ビルド後に `node tests/fields.ts` で列の型と必須指定を検証できます。`node tests/permissions.ts` はポリシーの自動検出、重複の拒否、テーブル・列参照の SQL 生成を確認します。`tests/config.ts` は CLI での事前登録と重複拒否、認証列のマッピング、Worker のロール、公開テーブルの切り替えを検証します。`tests/query.ts` は PostgreSQL 17 を使って RLS、Query の書き込み拒否、Mutation の更新と戻り値、権限エラー時のロールバックを検証します。スキーマとロールを作成できる専用のテスト DB を `FELIX_TEST_DATABASE_URL` に指定し、`node tests/config.ts` と `node tests/query.ts` を実行してください。

リリース時は package.json とロックファイルのバージョンを更新し、対応する Git タグの GitHub Release に npm pack の成果物を添付します。
