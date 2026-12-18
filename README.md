# kysely-clickhouse

A [ClickHouse](https://clickhouse.com/) dialect for [Kysely](https://kysely.dev/).

It talks to the ClickHouse HTTP interface with `fetch` and has no other dependency. It runs on Node.js, Bun, Deno, and any runtime with `fetch`.

- Values travel as typed server-side parameters, never pasted into the SQL.
- Results come back with JavaScript types: `Date`, maps, tuples, and exact 64-bit integers.
- Inserts send rows inline, the format ClickHouse parses fastest.
- Large results stream row by row.
- Updates and deletes run as synchronous mutations.
- Kysely migrations and introspection work.

## Requirements

- Kysely 0.29
- ClickHouse 26.8, the version the tests run against
- Node.js 22 or later, Bun 1.2 or later, or another runtime with `fetch`

## Install

Install the dialect next to Kysely:

```sh
npm install kysely kysely-clickhouse
```

## Connect

Pass the URL of the ClickHouse HTTP interface. The path of the URL selects the database, and its credentials sign every request:

```ts
import { Kysely } from "kysely";
import { ClickHouseDialect } from "kysely-clickhouse";

const db = new Kysely<Database>({
	dialect: new ClickHouseDialect({
		url: "https://<USER>:<PASSWORD>@<HOST>:8443/<DATABASE>",
	}),
});
```

The configuration takes these fields:

| Field | Description |
| --- | --- |
| `url` | The ClickHouse HTTP endpoint. Query parameters of the URL become settings. |
| `database` | The database, if it is not in the path of the URL. |
| `settings` | ClickHouse settings sent with every query. |
| `fetch` | A `fetch` function to use instead of the global one. |

The dialect sends these settings by default, and `settings` overrides any of them:

| Setting | Value | Reason |
| --- | --- | --- |
| `date_time_input_format` | `best_effort` | Accepts ISO 8601 dates. |
| `date_time_output_format` | `iso` | Returns dates the dialect turns into `Date`. |
| `output_format_json_quote_64bit_integers` | `1` | Keeps 64-bit integers exact. |
| `output_format_json_quote_decimals` | `1` | Keeps decimals exact. |
| `output_format_json_named_tuples_as_objects` | `1` | Returns named tuples as objects. |
| `join_use_nulls` | `1` | Fills unmatched join columns with `null`, as SQL does. |
| `mutations_sync` | `2` | Waits for updates and deletes on every replica. |

## Describe the tables

ClickHouse returns some types as strings to keep them exact. Use the column types of the package so that TypeScript knows:

```ts
import type { DateTime, Int64, MapColumn } from "kysely-clickhouse";

interface Database {
	reports: {
		id: string;
		received_at: DateTime;
		hits: Int64;
		headers: MapColumn;
		tags: string[];
	};
}
```

| Type | ClickHouse types | Reads as | Writes from |
| --- | --- | --- | --- |
| `Int64` | `Int64`, `UInt64`, and wider integers | `string` | `string`, `number`, or `bigint` |
| `DateTime` | `DateTime`, `DateTime64` | `Date` | `Date` or `string` |
| `CalendarDate` | `Date`, `Date32` | `string` | `string` |
| `Decimal` | `Decimal` | `string` | `string` or `number` |
| `MapColumn<V>` | `Map(String, V)` | `Record<string, V>` | `Map<string, V>` |

## Create tables

The `ch` object holds the ClickHouse types, and `mergeTree()` writes the engine clause:

```ts
import { sql } from "kysely";
import { ch, mergeTree } from "kysely-clickhouse";

await db.schema
	.createTable("reports")
	.addColumn("id", ch.UUID)
	.addColumn("received_at", ch.DateTime64(3, "UTC"))
	.addColumn("hits", ch.UInt64)
	.addColumn("headers", ch.Map(ch.String, ch.String))
	.addColumn("tags", ch.Array(ch.LowCardinality(ch.String)))
	.modifyEnd(
		mergeTree({
			partitionBy: sql`toYYYYMM(received_at)`,
			orderBy: ["received_at", "id"],
			ttl: sql`received_at + interval 90 day`,
		}),
	)
	.execute();
```

For another engine, use `engine()`:

```ts
import { engine } from "kysely-clickhouse";

engine("ReplacingMergeTree", { orderBy: "id" });
```

## Insert rows

Insert many rows in one statement. ClickHouse stores each insert as a new part, so batch your rows:

```ts
await db
	.insertInto("reports")
	.values(rows)
	.execute();
```

The result counts the written rows in `numInsertedOrUpdatedRows`.

## Query

Each value becomes a typed parameter, such as `{p1:String}`. The dialect infers the type from the JavaScript value:

| JavaScript | ClickHouse |
| --- | --- |
| `string` | `String` |
| `boolean` | `Bool` |
| `number` | `Int64` for a safe integer, `Float64` otherwise |
| `bigint` | `Int64`, `UInt64`, `Int128`, or `Int256`, from its size |
| `Date` | `DateTime64(3, 'UTC')` |
| `Uint8Array` | `String` |
| `Map` | `Map(K, V)` |
| array | `Array(T)` |
| other object | `String`, holding its JSON |

To choose the type yourself, wrap the value in `param()`:

```ts
import { param } from "kysely-clickhouse";

await db
	.selectFrom("reports")
	.selectAll()
	.where("shard", "=", param(3, "UInt8"))
	.execute();
```

An `in` list travels as one array parameter, whatever its length.

Parameters travel in the request body. When the SQL text itself reaches 128 KiB, they travel in the URL instead, where proxies and the ClickHouse logs can record them. Keep sensitive values out of such long queries.

## Stream results

`stream()` reads the rows while ClickHouse sends them. The query stops on the server when you break out of the loop:

```ts
for await (const report of db.selectFrom("reports").selectAll().stream(1000)) {
	handle(report);
}
```

## Update and delete

An update runs as an `alter table … update` mutation. A delete runs as a lightweight delete. Both wait until ClickHouse applies them:

```ts
await db.updateTable("reports").set({ hits: 0 }).where("id", "=", id).execute();

await db.deleteFrom("reports").where("received_at", "<", cutoff).execute();
```

Mutations rewrite whole parts of a table. Keep them rare and prefer an engine such as `ReplacingMergeTree` for frequent changes.

## Handle errors

A failed query throws a `ClickHouseError` with the code and type that ClickHouse reports:

```ts
import { ClickHouseError } from "kysely-clickhouse";

try {
	await query.execute();
} catch (error) {
	if (error instanceof ClickHouseError && error.type === "UNKNOWN_TABLE") {
		await createTables();
	}
}
```

| Field | Description |
| --- | --- |
| `status` | The HTTP status, or `0` if ClickHouse was unreachable. |
| `code` | The ClickHouse error code, such as `60`. |
| `type` | The ClickHouse error name, such as `UNKNOWN_TABLE`. |
| `queryId` | The ID of the query, to find it in `system.query_log`. |

## Run migrations

The Kysely `Migrator` works as with any dialect. ClickHouse has no locks, so run one migrator at a time, for example from one job at deploy time.

## Limits

ClickHouse lacks some SQL features. The dialect throws an error that names the alternative instead of sending a query that fails:

| Feature | Alternative |
| --- | --- |
| `returning` | Select the rows in a second query. |
| `on conflict` | Insert into a `ReplacingMergeTree` table and read it with `final`. |
| Transactions | Insert every row in one statement. |
| Row locks | None. Design writes to be idempotent. |
| Auto-increment | Default the column to `generateUUIDv7()`. |
| Unique indexes | None. ClickHouse indexes skip data, they do not enforce. |

## Contribute

Contributions are welcome. You need [Bun](https://bun.sh/) and Docker:

```sh
bun install
cp .env.example .env
bun run services:up
bun run test
```

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/), and releases are automatic.

## License

[MIT](LICENSE)
