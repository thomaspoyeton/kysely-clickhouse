import { beforeAll, describe, expect, test } from "bun:test";
import { sql } from "kysely";
import { Migrator } from "kysely/migration";
import {
	ClickHouseError,
	ch,
	type DateTime,
	type Int64,
	type MapColumn,
	mergeTree,
} from "../src/index.ts";
import { useDatabase } from "./support.ts";

interface Tables {
	reports: {
		workspace_id: string;
		url: string;
		received_at: DateTime;
		hits: Int64;
		headers: MapColumn;
		tags: string[];
	};
	sites: { id: string; name: string };
}

const { db } = useDatabase<Tables>();

beforeAll(async () => {
	await db.schema
		.createTable("reports")
		.addColumn("workspace_id", ch.UUID)
		.addColumn("url", ch.String)
		.addColumn("received_at", ch.DateTime64(3, "UTC"))
		.addColumn("hits", ch.UInt64)
		.addColumn("headers", ch.Map(ch.String, ch.String))
		.addColumn("tags", ch.Array(ch.LowCardinality(ch.String)))
		.modifyEnd(
			mergeTree({
				orderBy: ["workspace_id", "received_at"],
				partitionBy: sql`toYYYYMM(received_at)`,
			}),
		)
		.execute();

	await db.schema
		.createTable("sites")
		.addColumn("id", ch.UUID)
		.addColumn("name", ch.String)
		.modifyEnd(mergeTree({ orderBy: "id" }))
		.execute();
});

const WORKSPACE = "0190f5a2-7c4e-7000-8000-000000000001";
const AT = new Date("2026-12-18T10:20:30.456Z");

describe("ClickHouseDialect", () => {
	test("inserts rows and reads them back with their types", async () => {
		const result = await db
			.insertInto("reports")
			.values([
				{
					workspace_id: WORKSPACE,
					url: "https://shop.example/checkout",
					received_at: AT,
					hits: "18446744073709551615",
					headers: new Map([["content-security-policy", "default-src 'self'"]]),
					tags: ["csp", "payment"],
				},
				{
					workspace_id: WORKSPACE,
					url: "https://shop.example/",
					received_at: AT,
					hits: 1,
					headers: new Map(),
					tags: [],
				},
			])
			.executeTakeFirst();

		expect(result.numInsertedOrUpdatedRows).toBe(2n);

		const row = await db
			.selectFrom("reports")
			.selectAll()
			.where("workspace_id", "=", WORKSPACE)
			.where("url", "in", ["https://shop.example/checkout"])
			.where("received_at", "=", AT)
			.executeTakeFirstOrThrow();

		expect(row).toEqual({
			workspace_id: WORKSPACE,
			url: "https://shop.example/checkout",
			received_at: AT,
			hits: "18446744073709551615",
			headers: { "content-security-policy": "default-src 'self'" },
			tags: ["csp", "payment"],
		});
	});

	test("names the columns of a join as Kysely expects", async () => {
		await db
			.insertInto("sites")
			.values({ id: WORKSPACE, name: "Shop" })
			.execute();

		const rows = await db
			.selectFrom("reports")
			.innerJoin("sites", "sites.id", "reports.workspace_id")
			.select(["reports.url", "sites.name"])
			.orderBy("reports.url")
			.execute();

		expect(rows).toEqual([
			{ url: "https://shop.example/", name: "Shop" },
			{ url: "https://shop.example/checkout", name: "Shop" },
		]);
	});

	test("runs a mutation synchronously", async () => {
		await db
			.updateTable("sites")
			.set({ name: "Renamed" })
			.where("id", "=", WORKSPACE)
			.execute();

		const site = await db
			.selectFrom("sites")
			.select("name")
			.executeTakeFirstOrThrow();

		expect(site.name).toBe("Renamed");
	});

	test("streams rows in chunks", async () => {
		const urls: string[] = [];

		for await (const row of db
			.selectFrom("reports")
			.select("url")
			.orderBy("url")
			.stream(1))
			urls.push(row.url);

		expect(urls).toEqual([
			"https://shop.example/",
			"https://shop.example/checkout",
		]);
	});

	test("turns a server error into a ClickHouseError with its code and type", async () => {
		const error = await sql`select * from missing_table`
			.execute(db)
			.catch((caught: unknown) => caught);

		expect(error).toBeInstanceOf(ClickHouseError);
		expect(error).toMatchObject({
			code: 60,
			type: "UNKNOWN_TABLE",
			status: 404,
		});
	});

	test("runs Kysely migrations", async () => {
		const migrator = new Migrator({
			db,
			provider: {
				getMigrations: async () => ({
					"0001-events": {
						up: (kysely) =>
							kysely.schema
								.createTable("events")
								.addColumn("id", ch.UUID)
								.modifyEnd(mergeTree({ orderBy: "id" }))
								.execute(),
					},
				}),
			},
		});

		const { error, results } = await migrator.migrateToLatest();

		expect(error).toBeUndefined();
		expect(results?.map((result) => result.status)).toEqual(["Success"]);
		expect(
			(await db.introspection.getTables()).map((table) => table.name),
		).toContain("events");
	});
});
