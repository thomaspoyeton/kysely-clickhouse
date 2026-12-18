import type {
	AbortableOperationOptions,
	CompiledQuery,
	DatabaseConnection,
	QueryResult,
} from "kysely";
import { ClickHouseError } from "../errors.ts";
import { type ColumnMeta, type Row, rowDecoder } from "../results/decode.ts";
import { renameRow, resultKeys, resultNaming } from "../results/naming.ts";
import type { ClickHouseSettings, Endpoint } from "./endpoint.ts";
import { requestBody } from "./request.ts";
import { STREAM_FORMAT, streamRows } from "./stream.ts";

interface JsonResult {
	meta?: ColumnMeta[];
	data?: Row[];
}

function formatError(response: Response): ClickHouseError {
	const format = response.headers.get("x-clickhouse-format") ?? "an unknown";

	return new ClickHouseError(
		`ClickHouse answered in ${format} format, which Kysely cannot read. Remove the FORMAT clause.`,
		{ status: response.status },
	);
}

function writtenRows(response: Response): bigint | undefined {
	const summary = response.headers.get("x-clickhouse-summary");

	try {
		const written = summary
			? (JSON.parse(summary) as { written_rows?: string }).written_rows
			: undefined;

		return written === undefined ? undefined : BigInt(written);
	} catch {
		return undefined;
	}
}

export class ClickHouseConnection implements DatabaseConnection {
	readonly #endpoint: Endpoint;
	#queryId: string | undefined;

	constructor(endpoint: Endpoint) {
		this.#endpoint = endpoint;
	}

	async #send(
		query: CompiledQuery,
		settings: ClickHouseSettings,
		signal?: AbortSignal,
	): Promise<Response> {
		const { origin, headers, fetch } = this.#endpoint;
		const target = new URL(origin);
		const queryId = crypto.randomUUID();

		for (const [name, value] of Object.entries({
			...this.#endpoint.settings,
			...settings,
		})) {
			target.searchParams.set(name, String(value));
		}

		target.searchParams.set("query_id", queryId);

		const { body, contentType } = requestBody(query, target);

		this.#queryId = queryId;

		try {
			return await fetch(target, {
				method: "POST",
				redirect: "error",
				headers: contentType
					? { ...headers, "Content-Type": contentType }
					: headers,
				body,
				signal: signal ?? null,
			});
		} catch (error) {
			this.#queryId = undefined;

			if (signal?.aborted) throw error;

			throw new ClickHouseError(
				`cannot reach ClickHouse at ${origin.origin}: ${String(error)}`,
				{
					status: 0,
					queryId,
					cause: error,
				},
			);
		}
	}

	async executeQuery<R>(query: CompiledQuery): Promise<QueryResult<R>> {
		const response = await this.#send(query, {
			default_format: "JSON",
			wait_end_of_query: 1,
		});
		const text = await response
			.text()
			.finally(() => (this.#queryId = undefined));

		if (!response.ok) throw ClickHouseError.fromResponse(text, response);

		const written =
			query.query.kind === "InsertQueryNode"
				? writtenRows(response)
				: undefined;
		const affected = written === undefined ? {} : { numAffectedRows: written };

		if (text.trim() === "") return { rows: [], ...affected };
		if (response.headers.get("x-clickhouse-format") !== "JSON")
			throw formatError(response);

		const { meta = [], data = [] } = JSON.parse(text) as JsonResult;
		const decode = rowDecoder(meta);
		const names = meta.map((column) => column.name);
		const keys = resultKeys(names, resultNaming(query.query));
		const rows = data.map((row) => renameRow(decode(row), names, keys));

		return { rows: rows as R[], ...affected };
	}

	async *streamQuery<R>(
		query: CompiledQuery,
		chunkSize = 1000,
		options?: AbortableOperationOptions,
	): AsyncIterableIterator<QueryResult<R>> {
		const signal = options?.signal;
		const cancel = () => void this.cancelQuery().catch(() => {});
		let response: Response | undefined;

		signal?.addEventListener("abort", cancel, { once: true });

		try {
			response = await this.#send(
				query,
				{
					default_format: STREAM_FORMAT,
					wait_end_of_query: 0,
					http_write_exception_in_output_format: 0,
				},
				signal,
			);

			if (!response.ok)
				throw ClickHouseError.fromResponse(await response.text(), response);
			if (response.headers.get("x-clickhouse-format") !== STREAM_FORMAT)
				throw formatError(response);

			let chunk: R[] = [];

			for await (const row of streamRows(
				response,
				resultNaming(query.query),
				signal,
			)) {
				chunk.push(row as R);

				if (chunk.length >= chunkSize) {
					yield { rows: chunk };
					chunk = [];
				}
			}

			if (chunk.length > 0) yield { rows: chunk };
		} finally {
			signal?.removeEventListener("abort", cancel);
			this.#queryId = undefined;
			await response?.body?.cancel().catch(() => {});
		}
	}

	async cancelQuery(): Promise<void> {
		const queryId = this.#queryId;

		if (!queryId) return;

		const { origin, headers, fetch } = this.#endpoint;

		const response = await fetch(origin, {
			method: "POST",
			redirect: "error",
			headers,
			body: `KILL QUERY WHERE query_id = '${queryId}' ASYNC`,
		});

		const text = await response.text();

		if (!response.ok) throw ClickHouseError.fromResponse(text, response);
	}
}
