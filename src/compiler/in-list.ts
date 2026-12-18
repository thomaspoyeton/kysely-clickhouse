import { byteLength } from "../params/byte-length.ts";
import { formatParam } from "../params/format.ts";
import { elementType } from "../params/infer.ts";
import { baseType } from "../params/type-parser.ts";

const ARRAY_ELEMENT_TYPES = new Set([
	"String",
	"Int64",
	"UInt64",
	"Float64",
	"Bool",
	"DateTime64(3, 'UTC')",
]);
const MAX_ARRAY_BYTES = 100 * 1024;

export function arrayElementType(
	values: readonly unknown[],
): string | undefined {
	const element = elementType(values);

	if (
		values.length === 0 ||
		!element ||
		!ARRAY_ELEMENT_TYPES.has(baseType(element))
	)
		return undefined;

	return element;
}

export function chunksOf(
	values: readonly unknown[],
	element: string,
): unknown[][] {
	const chunks: unknown[][] = [];
	let current: unknown[] = [];
	let bytes = 0;

	for (const value of values) {
		const size = byteLength(formatParam([value], `Array(${element})`));

		if (bytes + size > MAX_ARRAY_BYTES && current.length > 0) {
			chunks.push(current);
			current = [];
			bytes = 0;
		}

		current.push(value);
		bytes += size;
	}

	chunks.push(current);

	return chunks;
}
