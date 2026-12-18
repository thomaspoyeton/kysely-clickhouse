import { inferType, isTypedParam, UTC_DATE_TIME } from "./infer.ts";
import { baseType, parseType, tupleElement } from "./type-parser.ts";

type Target = "param" | "sql";

const ESCAPES: Record<string, string> = {
	"\\": "\\\\",
	"'": "\\'",
	"\n": "\\n",
	"\r": "\\r",
	"\t": "\\t",
	"\0": "\\0",
};

function escapeText(value: string, quoted: boolean): string {
	const special = quoted ? /[\\'\n\r\t\0]/g : /[\\\n\r\t\0]/g;

	return value.replace(special, (char) => ESCAPES[char] ?? char);
}

const quote = (value: string) => `'${escapeText(value, true)}'`;

function escapeBytes(bytes: Uint8Array): string {
	return [...bytes]
		.map((byte) => `\\x${byte.toString(16).padStart(2, "0")}`)
		.join("");
}

function formatNumber(value: number): string {
	if (Number.isNaN(value)) return "nan";
	if (value === Number.POSITIVE_INFINITY) return "inf";
	if (value === Number.NEGATIVE_INFINITY) return "-inf";

	return String(value);
}

function formatDate(date: Date, type: string, target: Target): string {
	const milliseconds = date.getTime();

	if (Number.isNaN(milliseconds))
		throw new TypeError("cannot bind an invalid Date");

	const { name } = parseType(type);
	const iso = date.toISOString();

	if (name === "Date" || name === "Date32") return iso.slice(0, 10);
	if (target === "sql" || (name !== "DateTime" && name !== "DateTime64"))
		return iso;

	if (type.includes("'UTC'")) {
		const text = iso.replace("T", " ").slice(0, -1);

		return name === "DateTime" ? text.slice(0, 19) : text;
	}

	const seconds = Math.floor(milliseconds / 1000);

	if (name === "DateTime") return String(seconds);

	return `${seconds}.${String(milliseconds - seconds * 1000).padStart(3, "0")}`;
}

function formatTuple(value: unknown, type: string, target: Target): string {
	const elements = parseType(type).args.map(tupleElement);

	const items = Array.isArray(value)
		? value.map((item, index) =>
				formatQuoted(item, elements[index]?.type ?? inferType(item), target),
			)
		: elements.map((element) => {
				const fields = value as Record<string, unknown>;

				if (
					element.name === undefined ||
					!Object.hasOwn(fields, element.name)
				) {
					throw new TypeError(
						`the object for ${type} has no ${element.name ?? "unnamed"} field`,
					);
				}

				return formatQuoted(fields[element.name], element.type, target);
			});

	return target === "sql" && items.length === 1
		? `tuple(${items[0]})`
		: `(${items.join(", ")})`;
}

function formatMap(value: unknown, type: string, target: Target): string {
	const entries =
		value instanceof Map ? [...value] : Object.entries(value as object);
	const [keyType = "String", valueType = "String"] = parseType(type).args;

	const items = entries.map(
		([key, item]) =>
			`${formatQuoted(key, keyType, target)}: ${formatQuoted(item, valueType, target)}`,
	);

	return `{${items.join(", ")}}`;
}

function formatQuoted(value: unknown, type: string, target: Target): string {
	const base = baseType(type);
	const { name, args } = parseType(base);

	if (value === null || value === undefined) return "NULL";
	if (typeof value === "string") return quote(value);
	if (typeof value === "number") return formatNumber(value);
	if (typeof value === "bigint" || typeof value === "boolean")
		return String(value);
	if (value instanceof Uint8Array) return `'${escapeBytes(value)}'`;

	if (value instanceof Date) {
		const text = formatDate(value, base, target);

		return target === "param" && /^\d+(\.\d+)?$/.test(text)
			? text
			: quote(text);
	}

	if (name === "Tuple") return formatTuple(value, base, target);
	if (value instanceof Map || name === "Map")
		return formatMap(value, base, target);

	if (Array.isArray(value)) {
		const element =
			name === "Array" && args[0]
				? args[0]
				: (parseType(inferType(value)).args[0] ?? "String");

		return `[${value.map((item) => formatQuoted(item, element, target)).join(", ")}]`;
	}

	return quote(JSON.stringify(value));
}

export function formatParam(value: unknown, type: string): string {
	const base = baseType(type);
	const { name } = parseType(base);

	if (value === null || value === undefined) return "\\N";
	if (value instanceof Uint8Array) return escapeBytes(value);
	if (value instanceof Date) return formatDate(value, base, "param");
	if (typeof value === "number") return formatNumber(value);
	if (typeof value === "bigint" || typeof value === "boolean")
		return String(value);
	if (typeof value === "string") return escapeText(value, false);

	if (
		Array.isArray(value) ||
		value instanceof Map ||
		name === "Map" ||
		name === "Tuple"
	) {
		return formatQuoted(value, base, "param");
	}

	return escapeText(JSON.stringify(value), false);
}

export function formatLiteral(value: unknown, nested: boolean): string {
	if (isTypedParam(value)) {
		if (value.value === null || value.value === undefined)
			return `CAST(NULL AS ${value.type})`;

		const literal = formatQuoted(value.value, value.type, "sql");

		return parseType(baseType(value.type)).name === "Map"
			? literal
			: `CAST(${literal} AS ${value.type})`;
	}

	if (nested && value instanceof Date) {
		return `toDateTime64('${formatDate(value, UTC_DATE_TIME, "param")}', 3, 'UTC')`;
	}

	if (value instanceof Map) return formatMap(value, "Map", "sql");

	const literal = formatQuoted(
		value,
		value === null || value === undefined ? "Nothing" : inferType(value),
		"sql",
	);

	return nested && literal.startsWith("-") ? `(${literal})` : literal;
}
