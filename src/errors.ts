const EXCEPTION = /Code: (\d+)\. DB::Exception: /g;
const VERSION_SUFFIX = " (version ";
const TYPE_SUFFIX = / \(([A-Z][A-Z0-9_]*)\)$/;
const TYPE_WINDOW = 256;

export interface ClickHouseErrorDetails {
	status: number;
	code?: number | undefined;
	type?: string | undefined;
	queryId?: string | undefined;
	cause?: unknown;
}

function codeOf(text: string, header: string | null): number | undefined {
	if (header) return Number(header);

	const match = [...text.matchAll(EXCEPTION)].at(-1);

	return match ? Number(match[1]) : undefined;
}

function typeOf(head: string): { type?: string; length: number } {
	const window = head.slice(-TYPE_WINDOW);
	const match = TYPE_SUFFIX.exec(window);

	return match?.[1]
		? { type: match[1], length: match[0].length }
		: { length: 0 };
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
		const status = response.status;
		const queryId = response.headers.get("x-clickhouse-query-id") ?? undefined;
		const code = codeOf(
			text,
			response.headers.get("x-clickhouse-exception-code"),
		);
		const marker = `Code: ${code}. DB::Exception: `;
		const end = text.lastIndexOf(VERSION_SUFFIX);
		const head = end === -1 ? text : text.slice(0, end);
		const start = code === undefined ? -1 : head.lastIndexOf(marker);
		const { type, length } = typeOf(head);
		const message = head
			.slice(start === -1 ? 0 : start + marker.length, head.length - length)
			.trim();

		return new ClickHouseError(message || `ClickHouse answered ${status}`, {
			status,
			code,
			type,
			queryId,
		});
	}
}
