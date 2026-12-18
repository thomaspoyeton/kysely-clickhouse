import { parseType, tupleElement } from "../params/type-parser.ts";

export interface ColumnMeta {
	readonly name: string;
	readonly type: string;
}

export type Row = Record<string, unknown>;

type Decoder = (value: unknown) => unknown;

const WIDE_INTEGER = /^U?Int(64|128|256)$/;

function tupleDecoder(args: readonly string[]): Decoder | undefined {
	const elements = args.map(tupleElement).map((element) => ({
		name: element.name,
		decode: decoderFor(element.type),
	}));

	if (elements.every((element) => !element.decode)) return undefined;

	return (value) => {
		if (Array.isArray(value)) {
			return value.map(
				(item, index) => elements[index]?.decode?.(item) ?? item,
			);
		}

		if (!value || typeof value !== "object") return value;

		const decoded: Row = { ...value };

		for (const { name, decode } of elements) {
			if (name && decode && name in decoded)
				decoded[name] = decode(decoded[name]);
		}

		return decoded;
	};
}

function decoderFor(type: string): Decoder | undefined {
	const { name, args } = parseType(type);
	const inner = args[name === "Map" ? 1 : 0];
	const decodeInner = inner ? decoderFor(inner) : undefined;

	if (name === "Nullable" || name === "LowCardinality") {
		return (
			decodeInner && ((value) => (value === null ? null : decodeInner(value)))
		);
	}

	if (name === "Array") {
		return (
			decodeInner &&
			((value) => (Array.isArray(value) ? value.map(decodeInner) : value))
		);
	}

	if (name === "Map") {
		return (
			decodeInner &&
			((value) =>
				value && typeof value === "object"
					? Object.fromEntries(
							Object.entries(value).map(([key, item]) => [
								key,
								decodeInner(item),
							]),
						)
					: value)
		);
	}

	if (name === "Tuple") return tupleDecoder(args);

	if (name === "DateTime" || name === "DateTime64") {
		return (value) => (typeof value === "string" ? new Date(value) : value);
	}

	if (WIDE_INTEGER.test(name)) {
		return (value) => (typeof value === "number" ? String(value) : value);
	}

	return undefined;
}

export function rowDecoder(columns: readonly ColumnMeta[]): (row: Row) => Row {
	const decoders = columns.flatMap(({ name, type }) => {
		const decode = decoderFor(type);

		return decode ? [{ name, decode }] : [];
	});

	return (row) => {
		for (const { name, decode } of decoders) {
			if (name in row) row[name] = decode(row[name]);
		}

		return row;
	};
}
