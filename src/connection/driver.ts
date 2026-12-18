import type { DatabaseConnection, Driver } from "kysely";
import { ClickHouseConnection } from "./connection.ts";
import {
	type ClickHouseConfig,
	type Endpoint,
	resolveEndpoint,
} from "./endpoint.ts";

export class ClickHouseDriver implements Driver {
	readonly #endpoint: Endpoint;

	constructor(config: ClickHouseConfig) {
		this.#endpoint = resolveEndpoint(config);
	}

	async init(): Promise<void> {}

	async acquireConnection(): Promise<DatabaseConnection> {
		return new ClickHouseConnection(this.#endpoint);
	}

	async beginTransaction(): Promise<void> {
		throw new Error(
			"ClickHouse has no transactions over HTTP. Run the queries one by one, or insert every row in one statement.",
		);
	}

	async commitTransaction(): Promise<void> {}

	async rollbackTransaction(): Promise<void> {}

	async releaseConnection(): Promise<void> {}

	async destroy(): Promise<void> {}
}
