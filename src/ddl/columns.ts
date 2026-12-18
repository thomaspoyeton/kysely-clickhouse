import type { ColumnType } from "kysely";

export type Int64 = ColumnType<
	string,
	string | number | bigint,
	string | number | bigint
>;

export type DateTime = ColumnType<Date, Date | string, Date | string>;

export type CalendarDate = ColumnType<string, string, string>;

export type Decimal = ColumnType<string, string | number, string | number>;

export type MapColumn<V = string> = ColumnType<
	Record<string, V>,
	Map<string, V>,
	Map<string, V>
>;
