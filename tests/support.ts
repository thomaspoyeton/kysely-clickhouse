import { afterAll, beforeAll } from "bun:test";
import { Kysely } from "kysely";
import { ClickHouseDialect } from "../src/index.ts";

const TEST_URL = process.env.TEST_CLICKHOUSE_URL ?? "";

export function useDatabase<Tables>() {
	const name = `test_${crypto.randomUUID().replaceAll("-", "")}`;
	const admin = new Kysely<unknown>({
		dialect: new ClickHouseDialect({ url: TEST_URL }),
	});
	const db = new Kysely<Tables>({
		dialect: new ClickHouseDialect({ url: TEST_URL, database: name }),
	});

	beforeAll(async () => {
		if (!TEST_URL)
			throw new Error(
				"set TEST_CLICKHOUSE_URL, as in .env.example, and run bun run services:up",
			);

		await admin.schema.createSchema(name).execute();
	});

	afterAll(async () => {
		await admin.schema.dropSchema(name).ifExists().execute();
	});

	return { name, db };
}
