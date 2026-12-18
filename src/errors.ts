const EXCEPTION = /Code: (\d+)\. DB::Exception: /g;
const MESSAGE_END =
	/ \(version [^\n]*\)|\r?\n\d+ [a-z]+\r?\n|\r?\n__exception__/;
const MESSAGE_AND_TYPE = /^([\s\S]*?)(?: \(([A-Z][A-Z0-9_]*)\))?\.?$/;

export interface ClickHouseErrorDetails {
	status: number;
	code?: number | undefined;
	type?: string | undefined;
	queryId?: string | undefined;
	cause?: unknown;
}

export class ClickHouseError extends Error {
	override readonly name = "ClickHouseError";
	readonly status: number;
	readonly code: number | undefined;
	readonly type: string | undefined;
	readonly queryId: string | undefined;

	constructor(message: string, details: ClickHouseErrorDetails) {
		super(message, { cause: details.cause });
		this.status = details.status;
		this.code = details.code;
		this.type = details.type;
		this.queryId = details.queryId;
	}

	static fromResponse(body: string, response: Response): ClickHouseError {
		const text = body.trim();
		const match = [...text.matchAll(EXCEPTION)].at(-1);
		const queryId = response.headers.get("x-clickhouse-query-id") ?? undefined;
		const status = response.status;

		if (!match) {
			const code = response.headers.get("x-clickhouse-exception-code");

			return new ClickHouseError(text || `ClickHouse answered ${status}`, {
				status,
				code: code ? Number(code) : undefined,
				queryId,
			});
		}

		const rest = text.slice((match.index ?? 0) + match[0].length);
		const end = MESSAGE_END.exec(rest);
		const full = (end ? rest.slice(0, end.index) : rest).trim();
		const [, message = full, type] = MESSAGE_AND_TYPE.exec(full) ?? [];

		return new ClickHouseError(message, {
			status,
			code: Number(match[1]),
			type,
			queryId,
		});
	}
}
