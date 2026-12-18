import type { CompiledQuery } from "kysely";
import { byteLength } from "../params/byte-length.ts";
import { formatParam } from "../params/format.ts";
import { inferType, isTypedParam } from "../params/infer.ts";

export interface RequestBody {
	readonly body: string;
	readonly contentType?: string;
}

const MAX_FIELDS = 1000;
const MAX_FIELD_BYTES = 128 * 1024;
const MAX_URL_BYTES = 1024 * 1024;

function multipart(
	fields: readonly (readonly [string, string])[],
): RequestBody {
	let boundary = `kysely-clickhouse-${crypto.randomUUID()}`;

	while (fields.some(([, value]) => value.includes(boundary))) {
		boundary = `kysely-clickhouse-${crypto.randomUUID()}`;
	}

	const parts = fields.map(
		([name, value]) =>
			`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
	);

	return {
		body: `${parts.join("")}--${boundary}--\r\n`,
		contentType: `multipart/form-data; boundary=${boundary}`,
	};
}

function encodedParams(parameters: readonly unknown[]): [string, string][] {
	const params = parameters.map((parameter, index): [string, string] => {
		const [value, type] = isTypedParam(parameter)
			? [parameter.value, parameter.type]
			: [parameter, inferType(parameter)];

		return [`param_p${index + 1}`, formatParam(value, type)];
	});

	const tooLong = params.find(
		([, value]) => byteLength(value) >= MAX_FIELD_BYTES,
	);

	if (tooLong) {
		throw new RangeError(
			`parameter ${tooLong[0].slice("param_".length)} is over 128 KiB once encoded, the limit of ClickHouse. Insert the value with insertInto instead.`,
		);
	}

	if (params.length >= MAX_FIELDS) {
		throw new RangeError(
			`the query binds ${params.length} parameters, and ClickHouse takes at most ${MAX_FIELDS - 1}. Bind a long list as one array.`,
		);
	}

	return params;
}

export function requestBody(
	{ sql, parameters }: CompiledQuery,
	target: URL,
): RequestBody {
	if (parameters.length === 0) return { body: sql };

	const params = encodedParams(parameters);

	if (byteLength(sql) < MAX_FIELD_BYTES)
		return multipart([["query", sql], ...params]);

	for (const [name, value] of params) target.searchParams.set(name, value);

	if (byteLength(target.href) >= MAX_URL_BYTES) {
		throw new RangeError(
			"the query is over 128 KiB and its parameters do not fit in the URL. Shorten the query.",
		);
	}

	return { body: sql };
}
