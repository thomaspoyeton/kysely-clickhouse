import {
	type DatabaseIntrospector,
	type DatabaseMetadataOptions,
	type Kysely,
	type SchemaMetadata,
	sql,
	type TableMetadata,
} from "kysely";
import {
	DEFAULT_MIGRATION_LOCK_TABLE,
	DEFAULT_MIGRATION_TABLE,
} from "kysely/migration";

const VIEW_ENGINES = new Set([
	"View",
	"MaterializedView",
	"LiveView",
	"WindowView",
]);

interface TableRow {
	name: string;
	database: string;
	engine: string;
}

interface ColumnRow {
	table: string;
	name: string;
	type: string;
	default_kind: string;
	comment: string;
}

export class ClickHouseIntrospector implements DatabaseIntrospector {
	readonly #db: Kysely<unknown>;

	constructor(db: Kysely<unknown>) {
		this.#db = db;
	}

	async getSchemas(): Promise<SchemaMetadata[]> {
		const { rows } =
			await sql<SchemaMetadata>`select name from system.databases order by name`.execute(
				this.#db,
			);

		return rows;
	}

	async getTables(
		options: DatabaseMetadataOptions = { withInternalKyselyTables: false },
	): Promise<TableMetadata[]> {
		const internal = options.withInternalKyselyTables
			? sql``
			: sql`and name not in (${DEFAULT_MIGRATION_TABLE}, ${DEFAULT_MIGRATION_LOCK_TABLE})`;

		const { rows: tables } = await sql<TableRow>`
			select name, database, engine from system.tables
			where database = currentDatabase() and not is_temporary and not startsWith(name, '.inner') ${internal}
			order by name
		`.execute(this.#db);

		const { rows: columns } = await sql<ColumnRow>`
			select table, name, type, default_kind, comment from system.columns
			where database = currentDatabase()
			order by table, position
		`.execute(this.#db);

		const columnsByTable = Map.groupBy(columns, (column) => column.table);

		return tables.map((table) => ({
			name: table.name,
			schema: table.database,
			isView: VIEW_ENGINES.has(table.engine),
			isForeign: false,
			columns: (columnsByTable.get(table.name) ?? []).map((column) => ({
				name: column.name,
				dataType: column.type,
				isNullable: /^(LowCardinality\()?Nullable\(/.test(column.type),
				isAutoIncrementing: false,
				hasDefaultValue: column.default_kind !== "",
				...(column.comment && { comment: column.comment }),
			})),
		}));
	}
}
