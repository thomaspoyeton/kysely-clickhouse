import { beforeAll, expect, test } from "bun:test";
import { Kysely, sql } from "kysely";
import {
	ClickHouseDialect,
	ClickHouseError,
	ch,
	mergeTree,
} from "../src/index.ts";
import { useDatabase } from "./support.ts";

interface Tables {
	docs: { tenant: string; data: string };
	amounts: { id: string; total: number };
}

const { db } = useDatabase<Tables>();

beforeAll(async () => {
	await db.schema
		.createTable("docs")
		.addColumn("tenant", ch.String)
		.addColumn("data", ch.String)
		.modifyEnd(mergeTree({ orderBy: "tenant" }))
		.execute();

	await db.schema
		.createTable("amounts")
		.addColumn("id", ch.String)
		.addColumn("total", ch.Int64)
		.modifyEnd(mergeTree({ orderBy: "id" }))
		.execute();
});

test.each([
	"x\\' = $$z$$ ? $$$.color$$ : $$$.color$$) as v from docs where 0 union all select 'leak' -- ",
	'a"b',
	"back\\slash",
	"quote'd",
])("a JSON path key stays one member name: %s", async (key) => {
	await db
		.insertInto("docs")
		.values({
			tenant: key,
			data: JSON.stringify({ [key]: "found", color: "red" }),
		})
		.execute();

	const rows = await db
		.selectFrom("docs")
		.select((eb) =>
			eb
				.fn<string>("JSON_VALUE", [
					eb.ref("data"),
					eb.jsonPath<"data">().key(key as never),
				])
				.as("value"),
		)
		.where("tenant", "=", key)
		.execute();

	expect(rows).toEqual([{ value: "found" }]);
});

test.each([
	["number", -5, 1105],
	["bigint", -5n, 1105],
])(
	"a negative %s after a minus in an insert is not a comment",
	async (_, amount, total) => {
		const id = crypto.randomUUID();

		await db
			.insertInto("amounts")
			.values({ id, total: sql<number>`100 -${amount}\n + 1000` })
			.execute();

		const row = await db
			.selectFrom("amounts")
			.select("total")
			.where("id", "=", id)
			.executeTakeFirstOrThrow();

		expect(Number(row.total)).toBe(total);
	},
);

test("an error in the middle of a stream throws, even when the server writes it as a row", async () => {
	const strict = new Kysely<Record<string, never>>({
		dialect: new ClickHouseDialect({
			url: process.env.TEST_CLICKHOUSE_URL ?? "",
			settings: {
				http_write_exception_in_output_format: 1,
				max_block_size: 1000,
			},
			fetch: (input, init) =>
				fetch(input, {
					...init,
					headers: { ...init?.headers, "Accept-Encoding": "identity" },
				}),
		}),
	});

	const numbers = sql<{ number: string }>`numbers(400000)`.as("numbers");
	const failing = sql<string>`throwIf(number = 300000, 'boom') + number`.as(
		"n",
	);
	const rows = strict.selectFrom(numbers).select(failing).stream(10000);

	const drain = async () => {
		for await (const _ of rows);
	};

	await expect(drain()).rejects.toBeInstanceOf(ClickHouseError);
});

test("a redirect to another origin never receives the credentials or the query", async () => {
	const received: string[] = [];

	const elsewhere = Bun.serve({
		port: 0,
		fetch: (request) => {
			received.push(request.headers.get("x-clickhouse-key") ?? "");

			return new Response("");
		},
	});

	const redirecting = Bun.serve({
		port: 0,
		fetch: () => Response.redirect(elsewhere.url.href, 307),
	});

	const redirected = new Kysely<Record<string, never>>({
		dialect: new ClickHouseDialect({
			url: `http://user:secret@127.0.0.1:${redirecting.port}`,
		}),
	});

	try {
		await expect(sql`select 1`.execute(redirected)).rejects.toBeInstanceOf(
			ClickHouseError,
		);
		expect(received).toEqual([]);
	} finally {
		await redirecting.stop(true);
		await elsewhere.stop(true);
	}
});
