export interface ParsedType {
	name: string;
	args: string[];
}

export interface TupleElement {
	name?: string;
	type: string;
}

const NAMED_ELEMENT = /^([A-Za-z_][A-Za-z0-9_]*|`(?:[^`\\]|\\.)*`)\s+(.+)$/s;

function splitArguments(inner: string): string[] {
	const args: string[] = [];
	let depth = 0;
	let start = 0;
	let quote: string | undefined;

	for (let index = 0; index < inner.length; index++) {
		const char = inner[index];

		if (char === "\\") {
			index++;
		} else if (quote) {
			if (char === quote) quote = undefined;
		} else if (char === "'" || char === "`") {
			quote = char;
		} else if (char === "(") {
			depth++;
		} else if (char === ")") {
			depth--;
		} else if (char === "," && depth === 0) {
			args.push(inner.slice(start, index).trim());
			start = index + 1;
		}
	}

	args.push(inner.slice(start).trim());

	return args;
}

export function parseType(type: string): ParsedType {
	const trimmed = type.trim();
	const open = trimmed.indexOf("(");

	if (open === -1 || !trimmed.endsWith(")")) return { name: trimmed, args: [] };

	return {
		name: trimmed.slice(0, open),
		args: splitArguments(trimmed.slice(open + 1, -1)),
	};
}

export function baseType(type: string): string {
	const { name, args } = parseType(type);
	const wrapped = name === "Nullable" || name === "LowCardinality";

	return wrapped && args[0] ? baseType(args[0]) : type.trim();
}

export function tupleElement(arg: string): TupleElement {
	const [, name, type] = NAMED_ELEMENT.exec(arg) ?? [];

	if (!name || !type) return { type: arg };

	if (!name.startsWith("`")) return { name, type };

	return { name: name.slice(1, -1).replace(/\\(.)/g, "$1"), type };
}

const DATE_TYPE = /^(?:Date|Date32|DateTime|DateTime64)(?:\(|$)/;

export function isDateType(type: string): boolean {
	const base = baseType(type);
	const { name, args } = parseType(base);

	if (DATE_TYPE.test(base)) return true;

	return name === "Array" && args[0] !== undefined && isDateType(args[0]);
}
