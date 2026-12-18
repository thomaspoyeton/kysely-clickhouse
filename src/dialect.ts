import {
	type DatabaseIntrospector,
	type Dialect,
	type DialectAdapter,
	DialectAdapterBase,
	type Driver,
	type Kysely,
	type QueryCompiler,
} from "kysely";
import { ClickHouseQueryCompiler } from "./compiler/compiler.ts";
import { ClickHouseDriver } from "./connection/driver.ts";
import type { ClickHouseConfig } from "./connection/endpoint.ts";
import { ClickHouseIntrospector } from "./introspector.ts";

class ClickHouseAdapter extends DialectAdapterBase {
	override get supportsCreateIfNotExists(): boolean {
		return true;
	}

	override get supportsTransactionalDdl(): boolean {
		return false;
	}

	override get supportsReturning(): boolean {
		return false;
	}

	async acquireMigrationLock(): Promise<void> {}

	async releaseMigrationLock(): Promise<void> {}
}

export class ClickHouseDialect implements Dialect {
	readonly #config: ClickHouseConfig;

	constructor(config: ClickHouseConfig) {
		this.#config = { ...config };
	}

	createDriver(): Driver {
		return new ClickHouseDriver(this.#config);
	}

	createQueryCompiler(): QueryCompiler {
		return new ClickHouseQueryCompiler();
	}

	createAdapter(): DialectAdapter {
		return new ClickHouseAdapter();
	}

	createIntrospector(db: Kysely<unknown>): DatabaseIntrospector {
		return new ClickHouseIntrospector(db);
	}
}
