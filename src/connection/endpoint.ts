type Fetch = (
	input: string | URL | Request,
	init?: RequestInit,
) => Promise<Response>;

export type ClickHouseSettings = Record<string, string | number | boolean>;

export interface ClickHouseConfig {
	readonly url: string;
	readonly database?: string;
	readonly settings?: ClickHouseSettings;
	readonly fetch?: Fetch;
}

export interface Endpoint {
	readonly origin: URL;
	readonly headers: Readonly<Record<string, string>>;
	readonly settings: ClickHouseSettings;
	readonly fetch: Fetch;
}

const DEFAULT_SETTINGS: ClickHouseSettings = {
	date_time_input_format: "best_effort",
	date_time_output_format: "iso",
	output_format_json_quote_64bit_integers: 1,
	output_format_json_quote_decimals: 1,
	output_format_json_named_tuples_as_objects: 1,
	join_use_nulls: 1,
	mutations_sync: 2,
	cancel_http_readonly_queries_on_client_close: 1,
};

export function resolveEndpoint(config: ClickHouseConfig): Endpoint {
	const url = new URL(config.url);
	const path = decodeURIComponent(url.pathname.replace(/^\/+|\/+$/g, ""));
	const database = config.database ?? (path || undefined);
	const headers: Record<string, string> = {};
	const user = decodeURIComponent(url.username);
	const password = decodeURIComponent(url.password);

	if (user) headers["X-ClickHouse-User"] = user;
	if (password) headers["X-ClickHouse-Key"] = password;

	return {
		origin: new URL(url.origin),
		headers,
		settings: {
			...DEFAULT_SETTINGS,
			...Object.fromEntries(url.searchParams),
			...config.settings,
			...(database ? { database } : {}),
		},
		fetch: config.fetch ?? globalThis.fetch,
	};
}
