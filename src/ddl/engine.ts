import { type Expression, type RawBuilder, sql } from "kysely";

type KeyExpression = string | Expression<unknown>;

type Keys = KeyExpression | readonly KeyExpression[];

type Settings = Record<string, string | number | boolean>;

export interface EngineClauses {
	readonly orderBy?: Keys;
	readonly partitionBy?: Keys;
	readonly primaryKey?: Keys;
	readonly sampleBy?: KeyExpression;
	readonly ttl?: Expression<unknown>;
	readonly settings?: Settings;
}

const ENGINE_NAME = /^[A-Za-z][A-Za-z0-9]*$/;
const SETTING_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

const key = (expression: KeyExpression) =>
	typeof expression === "string" ? sql.ref(expression) : expression;

function keyList(keys: Keys): RawBuilder<unknown> {
	if (!Array.isArray(keys)) return sql`${key(keys as KeyExpression)}`;
	if (keys.length === 0) return sql`tuple()`;
	if (keys.length === 1) return sql`${key(keys[0] as KeyExpression)}`;

	return sql`(${sql.join(keys.map(key))})`;
}

function settingList(values: Settings): RawBuilder<unknown> {
	const entries = Object.entries(values).map(([name, value]) => {
		if (!SETTING_NAME.test(name))
			throw new Error(`${name} is not a ClickHouse setting name`);

		return sql`${sql.raw(name)} = ${sql.lit(value)}`;
	});

	return sql.join(entries);
}

export function engine(
	name: string | Expression<unknown>,
	clauses: EngineClauses = {},
): RawBuilder<unknown> {
	if (typeof name === "string" && !ENGINE_NAME.test(name)) {
		throw new Error(
			`${name} is not an engine name. Pass arguments with sql\`${name}(...)\`.`,
		);
	}

	const { partitionBy, primaryKey, orderBy, sampleBy, ttl, settings } = clauses;
	const parts = [
		sql`engine = ${typeof name === "string" ? sql.raw(name) : name}`,
	];

	if (partitionBy !== undefined)
		parts.push(sql`partition by ${keyList(partitionBy)}`);
	if (primaryKey !== undefined)
		parts.push(sql`primary key ${keyList(primaryKey)}`);
	if (orderBy !== undefined) parts.push(sql`order by ${keyList(orderBy)}`);
	if (sampleBy !== undefined) parts.push(sql`sample by ${key(sampleBy)}`);
	if (ttl !== undefined) parts.push(sql`ttl ${ttl}`);
	if (settings && Object.keys(settings).length > 0)
		parts.push(sql`settings ${settingList(settings)}`);

	return sql.join(parts, sql` `);
}

export function mergeTree(clauses: EngineClauses): RawBuilder<unknown> {
	return engine("MergeTree", clauses);
}

export function settings(values: Settings): RawBuilder<unknown> {
	return sql`settings ${settingList(values)}`;
}
