# Felix

PostgreSQL と TypeScript を使う業務アプリ向けの SDK です。[顧客管理サンプル](https://github.com/felix-platform/felix-sample-app) で、顧客と請求書の定義から GraphQL API を起動する例を確認できます。

## アプリに導入する

Node.js 22.20 以上を使います。GitHub Releases のビルド済みパッケージを指定してください。

```sh
npm install https://github.com/felix-platform/felix/releases/download/v0.15.0/felix-sdk-0.15.0.tgz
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

テーブルの取得や関連の参照には PostGraphile が生成する Query を使えます。集計などの読み取り処理は `engine.resolvers` に含まれるファイルで `defineQuery` を default export します。たとえば顧客別の請求件数と合計金額を返す場合は、`apps/api/src/resolvers/invoiceStats.ts` を追加します。

```ts
import { defineQuery, nullable, typedSql } from "@felix/sdk";
import { count, eq, isNotNull, sql, sum } from "drizzle-orm";
import { customers } from "../db/customers.ts";
import { invoices } from "../db/invoices.ts";

const total = sum(invoices.amount);
const approved = isNotNull(invoices.approvedAt);
const stats = {
  customerId: customers.id,
  invoiceCount: typedSql(count(invoices.id), "Int!"),
  approvedCount: typedSql(count(invoices.approvedAt), "Int!"),
  totalYen: typedSql(sql`coalesce(${total}, 0)::text`, "String!"),
  approvedYen: typedSql(
    sql`coalesce(${total} filter (where ${approved}), 0)::text`,
    "String!",
  ),
};

export default defineQuery({
  name: "invoiceStats",
  table: "customers",
  input: { customerId: nullable(customers.id) },
  returns: [stats],
  async resolve({ customerId }, { db }) {
    return db
      .select(stats)
      .from(customers)
      .leftJoin(invoices, eq(invoices.customerId, customers.id))
      .where(customerId == null ? undefined : eq(customers.id, customerId))
      .groupBy(customers.id);
  },
});
```

Drizzle の列と SQL 式を `stats` にまとめ、同じオブジェクトを `select(stats)` と `returns: [stats]` に渡します。上の例では `count(invoices.id)` で請求書がない顧客も 0 件として扱います。金額は `coalesce(..., 0)::text` で、対象がない場合も `"0"` を返します。`filter` は承認済みの金額だけに適用します。

### SQL 式に GraphQL の型を指定する

`typedSql(式, 型)` は Drizzle の SQL 式に GraphQL の型を付けます。`defineQuery` と `defineMutation` の `returns` に、単一の値、オブジェクトの項目、配列の要素として指定できます。入力には使えません。

| 式 | 戻り値 |
|---|---|
| `typedSql(count(invoices.id), "Int!")` | 請求件数 |
| `typedSql(sum(invoices.amount), "String")` | 合計金額。対象がなければ `null` |
| `typedSql(avg(invoices.amount), "String")` | 平均金額。対象がなければ `null` |
| `typedSql(max(invoices.amount), "Int")` | 最高金額。対象がなければ `null` |
| `typedSql(min(invoices.amount), "Int")` | 最低金額。対象がなければ `null` |

集計関数は `drizzle-orm` からインポートします。独自の式にも `Boolean`、`Int`、`Float`、`String`、`UUID`、`Date` を指定できます。末尾の `!` は必須を表します。

Drizzle の結果型が分かる場合、TypeScript が型と NULL 許容性を検査します。たとえば `sum(invoices.amount)` は `string | null` なので、そのまま `"String!"` を指定するとエラーになります。`SQL<unknown>` では指定した型を使います。`typedSql` 自体は値を変換しないため、実際に返る値が合うように SQL のキャストや Drizzle の `mapWith()` を使ってください。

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
- `ctx.db` は読み取り専用トランザクション上の Drizzle です。型として公開するのは `select`、`selectDistinct`、`selectDistinctOn` です。更新や `ctx.enqueue` は Mutation で行います。

## 業務用の Mutation を追加する

`engine.resolvers` に含まれるファイルで `defineMutation` を default export します。以下は顧客の連絡先を更新する例です。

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

- `ctx.db` は PostGraphile のトランザクション上で動く Drizzle です。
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

Worker に `IDP_ISSUER` は不要です。API は従来どおり発行元を照合します。`ctx.activeUserIds()` は発行元を問わず、設定したテーブル内で有効かつロールがある全ユーザーの ID を返します。`ctx.asUser` は実行時にユーザーとロールを照合し、`engine.role` で RLS を適用します。どちらも独立したステップなので `ctx.step` で囲む必要はありません。完了済みステップの復旧時は保存した結果を使います。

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

3つのモジュールをまとめて `@felix/sdk` として配布します。アプリからは `defineConfig`、`definePermissions`、`defineQuery`、`defineMutation`、`defineWorkflow`、`defineSchedule`、`createDrizzle` をインポートできます。

### ディレクトリ構成と各ファイルの役割

```text
packages/
├── sdk/
│   ├── index.ts                    # defineConfig の設定に従い、認証・API・Worker を組み立てる
│   ├── cli.ts                      # felix コマンドで設定を読み、起動・移行・型生成を実行する
│   ├── dbos.ts                     # DBOSClient の作成・破棄、DB 初期化、キュー登録権限の付与、ctx.dbos の型定義を担う
│   ├── databaseAuth.ts             # API で発行元と有効ユーザーを照合し、ロールを取得する
│   ├── loadEngine.ts               # Resolver と権限定義を読み込み、エンジンの設定を組み立てる
│   ├── workerDb.ts                 # Worker の DB 接続を管理し、読み取り専用トランザクションで RLS を適用する
│   ├── moduleDiscovery.ts          # 設定のパスパターンに一致するファイルを重複なく列挙する
│   ├── resolver.ts                 # Query と Mutation の GraphQL 入出力型と実行ユーザーの取得を共通化する
│   ├── fields.ts                   # Drizzle の列と typedSql の型を解決し、nullable で必須指定を外す
│   ├── query.ts                    # 読み取り専用の Query と返却型を登録する
│   ├── mutation.ts                 # Mutation を登録し、同じトランザクションの db・user・enqueue を渡す
│   ├── permissions.ts              # 共通の権限定義から RLS ポリシーと操作可否の判定条件を作る
│   ├── tableRegistry.ts            # Drizzle のテーブルを収集し、認証用テーブルの必須列と型を検証する
│   ├── workflow.ts                 # Workflow の登録、ステップの実行と再試行を管理する
│   ├── schedule.ts                 # 定期実行の時刻と対象 Workflow を登録する
│   └── worker.ts                   # Workflow と Schedule を読み込み、DBOS Worker を起動・停止する
├── engine/
│   ├── index.ts                    # PostGraphile を初期化し、RLS 用にユーザー ID とロールを PostgreSQL に渡す
│   ├── httpServer.ts               # Hono に認証と GraphQL のルートを登録し、リクエストの送信元を検証する
│   ├── schemaExporter.ts           # GraphQL スキーマをファイルに書き出す
│   ├── drizzle.ts                  # PostGraphile と同じトランザクションで Drizzle を使えるようにする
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

ビルド後に `node tests/fields.ts` で列の型と必須指定を検証できます。`tests/query.ts` は PostgreSQL 17 を使って RLS、Query の書き込み拒否、Mutation の更新と戻り値、権限エラー時のロールバックを検証します。スキーマとロールを作成できる専用のテスト DB を `FELIX_TEST_DATABASE_URL` に指定し、`node tests/query.ts` を実行してください。

リリース時は package.json とロックファイルのバージョンを更新し、対応する Git タグの GitHub Release に npm pack の成果物を添付します。
