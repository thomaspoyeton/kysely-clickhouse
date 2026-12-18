import { beforeAll, expect, test } from "bun:test";
import { sql } from "kysely";
import { ch, mergeTree } from "../src/index.ts";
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
