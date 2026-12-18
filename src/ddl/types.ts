import { type Expression, type OperationNode, RawNode } from "kysely";

export class ClickHouseType implements Expression<unknown> {
	readonly sql: string;

	constructor(sql: string) {
		this.sql = sql;
	}

	get expressionType(): unknown {
		return undefined;
	}

	toOperationNode(): OperationNode {
		return RawNode.createWithSql(this.sql);
	}

	toString(): string {
		return this.sql;
	}
}

type TypeArgument = ClickHouseType | string;

const PLAIN_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;
const ENUM_RANGES = { Enum8: [-128, 127], Enum16: [-32768, 32767] } as const;

const sqlOf = (type: TypeArgument) =>
	typeof type === "string" ? type : type.sql;
const quote = (value: string) =>
	`'${value.replace(/[\\']/g, (char) => `\\${char}`)}'`;
const named = (name: string) => new ClickHouseType(name);

function identifier(name: string): string {
	return PLAIN_IDENTIFIER.test(name)
		? name
		: `\`${name.replace(/[\\`]/g, (char) => `\\${char}`)}\``;
}

function wholeNumber(value: number, label: string): number {
	if (!Number.isInteger(value) || value < 0)
		throw new RangeError(`${label} must be a whole number`);

	return value;
}

function enumType(
	name: keyof typeof ENUM_RANGES,
	values: Record<string, number> | readonly string[],
) {
	const [min, max] = ENUM_RANGES[name];
	const entries = Array.isArray(values)
		? values.map((key, index) => [key, index + 1] as const)
		: Object.entries(values);

	const items = entries.map(([key, value]) => {
		if (!Number.isInteger(value) || value < min || value > max) {
			throw new RangeError(
				`${name} values must be integers from ${min} to ${max}`,
			);
		}

		return `${quote(key)} = ${value}`;
	});

	return new ClickHouseType(`${name}(${items.join(", ")})`);
}

function tupleType(
	elements: readonly TypeArgument[] | Record<string, TypeArgument>,
): ClickHouseType {
	const items = Array.isArray(elements)
		? elements.map(sqlOf)
		: Object.entries(elements).map(
				([name, type]) => `${identifier(name)} ${sqlOf(type)}`,
			);

	return new ClickHouseType(`Tuple(${items.join(", ")})`);
}

export const ch = {
	type: (sql: string) => new ClickHouseType(sql),
	UInt8: named("UInt8"),
	UInt16: named("UInt16"),
	UInt32: named("UInt32"),
	UInt64: named("UInt64"),
	Int8: named("Int8"),
	Int16: named("Int16"),
	Int32: named("Int32"),
	Int64: named("Int64"),
	Float32: named("Float32"),
	Float64: named("Float64"),
	Bool: named("Bool"),
	String: named("String"),
	UUID: named("UUID"),
	Date: named("Date"),
	Date32: named("Date32"),
	IPv4: named("IPv4"),
	IPv6: named("IPv6"),
	JSON: named("JSON"),
	Decimal: (precision: number, scale: number) =>
		new ClickHouseType(
			`Decimal(${wholeNumber(precision, "precision")}, ${wholeNumber(scale, "scale")})`,
		),
	FixedString: (length: number) =>
		new ClickHouseType(`FixedString(${wholeNumber(length, "length")})`),
	DateTime: (timezone?: string) =>
		new ClickHouseType(timezone ? `DateTime(${quote(timezone)})` : "DateTime"),
	DateTime64: (precision = 3, timezone?: string) =>
		new ClickHouseType(
			`DateTime64(${wholeNumber(precision, "precision")}${timezone ? `, ${quote(timezone)}` : ""})`,
		),
	Enum8: (values: Record<string, number> | readonly string[]) =>
		enumType("Enum8", values),
	Enum16: (values: Record<string, number> | readonly string[]) =>
		enumType("Enum16", values),
	Nullable: (inner: TypeArgument) =>
		new ClickHouseType(`Nullable(${sqlOf(inner)})`),
	LowCardinality: (inner: TypeArgument) =>
		new ClickHouseType(`LowCardinality(${sqlOf(inner)})`),
	Array: (inner: TypeArgument) => new ClickHouseType(`Array(${sqlOf(inner)})`),
	Map: (key: TypeArgument, value: TypeArgument) =>
		new ClickHouseType(`Map(${sqlOf(key)}, ${sqlOf(value)})`),
	Tuple: tupleType,
	AggregateFunction: (fn: string, ...args: TypeArgument[]) =>
		new ClickHouseType(
			`AggregateFunction(${[fn, ...args.map(sqlOf)].join(", ")})`,
		),
	SimpleAggregateFunction: (fn: string, type: TypeArgument) =>
		new ClickHouseType(`SimpleAggregateFunction(${fn}, ${sqlOf(type)})`),
} as const;
