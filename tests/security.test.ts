import { beforeAll, expect, test } from "bun:test";
import { ch, mergeTree } from "../src/index.ts";
import { useDatabase } from "./support.ts";

interface Tables {
	docs: { tenant: string; data: string };
}

const { db } = useDatabase<Tables>();

beforeAll(async () => {
	await db.schema
		.createTable("docs")
		.addColumn("tenant", ch.String)
		.addColumn("data", ch.String)
		.modifyEnd(mergeTree({ orderBy: "tenant" }))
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
