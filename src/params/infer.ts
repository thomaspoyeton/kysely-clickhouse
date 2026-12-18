import { type RawBuilder, sql } from "kysely";

const TYPED = Symbol("kysely-clickhouse.typed-param");

export interface TypedParam {
	readonly [TYPED]: true;
	readonly value: unknown;
	readonly type: string;
}

export const UTC_DATE_TIME = "DateTime64(3, 'UTC')";

const INT64_MIN = -(2n ** 63n);
const INT64_MAX = 2n ** 63n - 1n;
const UINT64_MAX = 2n ** 64n - 1n;
const INT128_MIN = -(2n ** 127n);
const INT128_MAX = 2n ** 127n - 1n;

export function param<T>(value: T, type: string): RawBuilder<T> {
	const typed: TypedParam = { [TYPED]: true, value, type };

	return sql<T>`${typed}`;
}

export function isTypedParam(value: unknown): value is TypedParam {
	return typeof value === "object" && value !== null && TYPED in value;
}

function bigintType(value: bigint): string {
	if (value >= INT64_MIN && value <= INT64_MAX) return "Int64";
	if (value >= 0n && value <= UINT64_MAX) return "UInt64";
	if (value >= INT128_MIN && value <= INT128_MAX) return "Int128";

	return value >= 0n ? "UInt256" : "Int256";
}

function mapType(value: Map<unknown, unknown>): string {
	const keyType = elementType([...value.keys()]);
	const valueType = elementType([...value.values()]);

	if (!keyType || !valueType || keyType.startsWith("Nullable(")) {
		throw new TypeError(
			"cannot infer one ClickHouse type for the keys and one for the values of this Map. Wrap it in param(value, type).",
		);
	}

	return `Map(${keyType}, ${valueType})`;
}

export function inferType(value: unknown): string {
	if (typeof value === "string") return "String";
	if (typeof value === "boolean") return "Bool";
	if (typeof value === "bigint") return bigintType(value);
	if (typeof value === "number")
		return Number.isSafeInteger(value) ? "Int64" : "Float64";
	if (isTypedParam(value)) return value.type;
	if (value instanceof Date) return UTC_DATE_TIME;
	if (value instanceof Uint8Array) return "String";
	if (value instanceof Map) return mapType(value);

	if (Array.isArray(value)) {
		const element = elementType(value);

		if (!element) {
			throw new TypeError(
				"cannot infer one ClickHouse type for an array of mixed types. Wrap it in param(value, type).",
			);
		}

		return `Array(${element})`;
	}

	if (typeof value === "object" && value !== null) return "String";

	throw new TypeError(`cannot bind ${String(value)} as a ClickHouse parameter`);
}

export function elementType(values: readonly unknown[]): string | undefined {
	const present = values.filter(
		(value) => value !== null && value !== undefined,
	);
	const nullable = present.length < values.length;
	const types = new Set(present.map(inferType));

	if (types.has("Int64") && types.has("Float64")) types.delete("Int64");
	if (types.size > 1) return undefined;

	const [type = "Nothing"] = types;

	return nullable ? `Nullable(${type})` : type;
}
