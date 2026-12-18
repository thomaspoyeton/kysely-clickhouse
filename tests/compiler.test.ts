import { describe, expect, test } from "bun:test";
import { Kysely, sql } from "kysely";
import { ClickHouseDialect, param } from "../src/index.ts";

interface Tables {
	reports: {
		workspace_id: string;
		url: string;
		received_at: Date;
		count: number;
	};
	sites: { id: string; name: string };
}

const db = new Kysely<Tables>({
	dialect: new ClickHouseDialect({ url: "http://127.0.0.1:1" }),
});

describe("select", () => {
	test("binds values as typed ClickHouse parameters and quotes identifiers with backticks", () => {
		const { sql: text, parameters } = db
			.selectFrom("reports")
			.select(["url", "count"])
			.where("workspace_id", "=", "w1")
			.where("count", ">", 2)
			.where("received_at", ">", new Date(0))
			.compile();

		expect(text).toBe(
			"select `url`, `count` from `reports` where `workspace_id` = {p1:String} and `count` > {p2:Int64} and `received_at` > {p3:DateTime64(3, 'UTC')}",
		);

		expect(parameters).toHaveLength(3);
	});

	test("binds an IN list as one array, and wraps dates so ClickHouse compares them", () => {
		const strings = db
			.selectFrom("reports")
			.selectAll()
			.where("url", "in", ["a", "b"]);
		const dates = db
			.selectFrom("reports")
			.selectAll()
			.where("received_at", "in", [new Date(0)]);

		expect(strings.compile().sql).toBe(
			"select * from `reports` where `url` in {p1:Array(String)}",
		);

		expect(dates.compile().sql).toBe(
			"select * from `reports` where `received_at` in identity({p1:Array(DateTime64(3, 'UTC'))})",
		);
	});

	test("a typed param overrides the inferred type", () => {
		const { sql: text } = db
			.selectFrom("reports")
			.selectAll()
			.where("count", "=", param(7, "UInt8"))
			.compile();

		expect(text).toBe("select * from `reports` where `count` = {p1:UInt8}");
	});

	test("orders and limits the whole union, not its last member", () => {
		const query = db
			.selectFrom("reports")
			.select("url")
			.union(db.selectFrom("sites").select("name as url"))
			.orderBy("url")
			.limit(10);

		expect(query.compile().sql).toBe(
			"select * from (select `url` from `reports` union distinct select `name` as `url` from `sites`) order by `url` limit {p1:Int64}",
		);
	});
});

describe("writes", () => {
	test("inserts inline values, which ClickHouse parses fast", () => {
		const { sql: text, parameters } = db
			.insertInto("sites")
			.values([
				{ id: "s1", name: "O'Brien" },
				{ id: "s2", name: "shop" },
			])
			.compile();

		expect(text).toBe(
			"insert into `sites` (`id`, `name`) values ('s1', 'O\\'Brien'), ('s2', 'shop')",
		);
		expect(parameters).toEqual([]);
	});

	test("an update becomes a mutation, and a delete without where deletes every row", () => {
		const update = db
			.updateTable("sites")
			.set({ name: "x" })
			.where("id", "=", "s1");

		expect(update.compile().sql).toBe(
			"alter table `sites` update `name` = {p1:String} where `id` = {p2:String}",
		);
		expect(db.deleteFrom("sites").compile().sql).toBe(
			"delete from `sites` where true",
		);
	});

	test("refuses what ClickHouse cannot do, with the way around it", () => {
		expect(() =>
			db
				.insertInto("sites")
				.values({ id: "s1", name: "x" })
				.returningAll()
				.compile(),
		).toThrow("RETURNING");
		expect(() =>
			db.selectFrom("sites").selectAll().forUpdate().compile(),
		).toThrow("row locks");
		expect(() =>
			db.updateTable("sites").set({ name: "x" }).limit(1).compile(),
		).toThrow("limit or order");
	});
});

test("a schema is a database", () => {
	expect(db.schema.createSchema("analytics").ifNotExists().compile().sql).toBe(
		"create database if not exists `analytics`",
	);

	expect(sql`${sql.ref("a`b")}`.compile(db).sql).toBe("`a\\`b`");
});
