import {
	type AddIndexNode,
	type AlterColumnNode,
	type AlterTableNode,
	type BinaryOperationNode,
	type CompiledQuery,
	type CreateIndexNode,
	type CreateSchemaNode,
	DefaultQueryCompiler,
	type DeleteQueryNode,
	type DropSchemaNode,
	type ExplainNode,
	type InsertQueryNode,
	type OffsetNode,
	OperatorNode,
	type PrimitiveValueListNode,
	type QueryId,
	RawNode,
	type RootOperationNode,
	type SelectModifierNode,
	SelectQueryNode,
	type SetOperationNode,
	type TupleNode,
	type UpdateQueryNode,
	type ValueNode,
	type ValuesNode,
	WhereNode,
} from "kysely";
import { formatLiteral } from "../params/format.ts";
import { inferType } from "../params/infer.ts";
import { isDateType } from "../params/type-parser.ts";
import { arrayElementType, chunksOf } from "./in-list.ts";
import { orderAfterSetOperation } from "./set-operation.ts";

type Flag = "inlineValues" | "rowValue" | "inList" | "inTuple";

const LOCK_MODIFIERS = new Set([
	"ForUpdate",
	"ForShare",
	"ForKeyShare",
	"ForNoKeyUpdate",
	"SkipLocked",
	"NoWait",
]);
const SELECT_FIRST =
	"ClickHouse has no RETURNING. Select the rows in a second query.";
const NO_UPSERT =
	"ClickHouse has no upsert. Insert into a ReplacingMergeTree table and read it with FINAL.";

const JSON_PATH_ESCAPES: Record<string, string> = {
	"\\": "\\\\\\\\",
	"'": "\\'",
	'"': '\\\\"',
};

export class ClickHouseQueryCompiler extends DefaultQueryCompiler {
	readonly #flags: Record<Flag, boolean> = {
		inlineValues: false,
		rowValue: false,
		inList: false,
		inTuple: false,
	};

	override compileQuery(
		node: RootOperationNode,
		queryId: QueryId,
	): CompiledQuery {
		this.#flags.inlineValues = false;
		this.#flags.inList = false;

		return super.compileQuery(node, queryId);
	}

	#during(flag: Flag, value: boolean, visit: () => void): void {
		const previous = this.#flags[flag];

		this.#flags[flag] = value;

		try {
			visit();
		} finally {
			this.#flags[flag] = previous;
		}
	}

	#appendPlaceholder(parameter: unknown): void {
		this.addParameter(parameter);

		const type = inferType(parameter);
		const placeholder = `{p${this.numParameters}:${type}}`;

		if (!this.#flags.inList || !isDateType(type)) {
			this.append(placeholder);
		} else if (this.#flags.inTuple) {
			throw new Error(
				"ClickHouse cannot match a date inside a tuple of an IN list. Compare the date column alone.",
			);
		} else {
			this.append(`identity(${placeholder})`);
		}
	}

	#appendArrays(values: readonly unknown[], element: string): void {
		const chunks = chunksOf(values, element);
		const wrap = isDateType(element);

		if (chunks.length > 1) this.append("arrayConcat(");

		chunks.forEach((chunk, index) => {
			const placeholder = `{p${this.numParameters + 1}:Array(${element})}`;

			if (index > 0) this.append(", ");

			this.addParameter(chunk);
			this.append(wrap ? `identity(${placeholder})` : placeholder);
		});

		if (chunks.length > 1) this.append(")");
	}

	protected override appendValue(parameter: unknown): void {
		if (this.#flags.inlineValues) {
			this.append(formatLiteral(parameter, !this.#flags.rowValue));
		} else if (parameter === null || parameter === undefined) {
			this.append("null");
		} else {
			this.#appendPlaceholder(parameter);
		}
	}

	protected override visitValues(node: ValuesNode): void {
		this.#during("inlineValues", true, () => super.visitValues(node));
	}

	protected override visitValue(node: ValueNode): void {
		const inRow =
			this.#flags.inlineValues && this.parentNode?.kind === "ValueListNode";

		this.#during("rowValue", inRow, () => super.visitValue(node));
	}

	protected override visitPrimitiveValueList(
		node: PrimitiveValueListNode,
	): void {
		const element = this.#flags.inlineValues
			? undefined
			: arrayElementType(node.values);

		if (this.#flags.inlineValues) {
			this.#during("rowValue", true, () => super.visitPrimitiveValueList(node));
		} else if (element) {
			this.#appendArrays(node.values, element);
		} else {
			super.visitPrimitiveValueList(node);
		}
	}

	protected override visitSelectQuery(node: SelectQueryNode): void {
		this.#during("inList", false, () =>
			super.visitSelectQuery(orderAfterSetOperation(node)),
		);
	}

	protected override visitTuple(node: TupleNode): void {
		this.#during("inTuple", true, () => super.visitTuple(node));
	}

	protected override visitBinaryOperation(node: BinaryOperationNode): void {
		const operator = OperatorNode.is(node.operator)
			? node.operator.operator
			: undefined;

		if (operator !== "in" && operator !== "not in") {
			super.visitBinaryOperation(node);

			return;
		}

		this.visitNode(node.leftOperand);
		this.append(` ${operator} `);
		this.#during("inList", true, () => this.visitNode(node.rightOperand));
	}

	protected override getLeftIdentifierWrapper(): string {
		return "`";
	}

	protected override getRightIdentifierWrapper(): string {
		return "`";
	}

	protected override sanitizeIdentifier(identifier: string): string {
		return identifier.replace(/[\\`]/g, (char) => `\\${char}`);
	}

	protected override sanitizeStringLiteral(value: string): string {
		return value.replace(/[\\']/g, (char) => `\\${char}`);
	}

	protected override sanitizeJSONPathMemberValue(value: string): string {
		return value.replace(/[\\'"]/g, (char) => JSON_PATH_ESCAPES[char] ?? char);
	}

	protected override getAutoIncrement(): string {
		throw new Error(
			"ClickHouse has no auto-increment columns. Default the column to generateUUIDv7().",
		);
	}

	protected override visitUpdateQuery(node: UpdateQueryNode): void {
		if (node.returning || node.output) throw new Error(SELECT_FIRST);
		if (node.from || node.joins)
			throw new Error(
				"ClickHouse cannot join in an update. Filter with a subquery.",
			);
		if (node.limit || node.orderBy || node.top)
			throw new Error("ClickHouse cannot limit or order an update.");
		if (node.table?.kind === "AliasNode")
			throw new Error("ClickHouse cannot alias the table of an update.");
		if (node.explain || node.with)
			throw new Error("ClickHouse cannot explain or use WITH in an update.");

		this.append("alter table ");

		if (node.table) this.visitNode(node.table);

		this.append(" update ");

		if (node.updates) this.compileList(node.updates);

		this.append(" ");

		if (node.where) this.visitNode(node.where);
		else this.append("where true");
	}

	protected override visitInsertQuery(node: InsertQueryNode): void {
		if (node.explain)
			throw new Error("ClickHouse explains SELECT queries only.");
		if (node.returning || node.output) throw new Error(SELECT_FIRST);
		if (node.onConflict || node.onDuplicateKey) throw new Error(NO_UPSERT);

		const { endModifiers, values, ...head } = node;

		if (!endModifiers?.length || this.parentNode !== undefined) {
			super.visitInsertQuery(node);

			return;
		}

		super.visitInsertQuery(head);
		this.append(" ");
		this.compileList(endModifiers, " ");

		if (values) {
			this.append(" ");
			this.visitNode(values);
		}
	}

	protected override visitDeleteQuery(node: DeleteQueryNode): void {
		if (node.returning || node.output) throw new Error(SELECT_FIRST);
		if (node.explain) throw new Error("ClickHouse cannot explain a delete.");
		if (node.limit || node.orderBy || node.top)
			throw new Error("ClickHouse cannot limit or order a delete.");

		super.visitDeleteQuery({
			...node,
			where: node.where ?? WhereNode.create(RawNode.createWithSql("true")),
		});
	}

	protected override visitCreateSchema(node: CreateSchemaNode): void {
		this.append(
			node.ifNotExists ? "create database if not exists " : "create database ",
		);
		this.visitNode(node.schema);
	}

	protected override visitDropSchema(node: DropSchemaNode): void {
		this.append(node.ifExists ? "drop database if exists " : "drop database ");
		this.visitNode(node.schema);
	}

	#appendIndex(node: CreateIndexNode | AddIndexNode): void {
		if (node.unique) throw new Error("ClickHouse has no unique indexes.");
		if (node.ifNotExists) this.append("if not exists ");

		this.visitNode(node.name);

		if ("table" in node && node.table) {
			this.append(" on ");
			this.visitNode(node.table);
		}

		if (node.columns) {
			this.append(" (");
			this.compileList(node.columns);
			this.append(")");
		}

		this.append(" type ");

		if (node.using) this.visitNode(node.using);
		else this.append("minmax");
	}

	protected override visitCreateIndex(node: CreateIndexNode): void {
		this.append("create index ");
		this.#appendIndex(node);
	}

	protected override visitAddIndex(node: AddIndexNode): void {
		this.append("add index ");
		this.#appendIndex(node);
	}

	protected override visitExplain(node: ExplainNode): void {
		if (node.format)
			throw new Error(
				"ClickHouse takes EXPLAIN settings as options: explain(undefined, sql`json = 1`).",
			);

		this.append("explain");

		if (node.options) {
			this.append(" ");
			this.visitNode(node.options);
		}
	}

	protected override visitSelectModifier(node: SelectModifierNode): void {
		if (node.modifier && LOCK_MODIFIERS.has(node.modifier))
			throw new Error("ClickHouse has no row locks.");

		super.visitSelectModifier(node);
	}

	protected override visitAlterTable(node: AlterTableNode): void {
		const target = node.renameTo;

		if (!target) {
			super.visitAlterTable(node);

			return;
		}

		const schema = node.table.table.schema;
		const renameTo =
			schema && !target.table.schema
				? { ...target, table: { ...target.table, schema } }
				: target;

		this.append("rename table ");
		this.visitNode(node.table);
		this.append(" to ");
		this.visitNode(renameTo);
	}

	protected override visitAlterColumn(node: AlterColumnNode): void {
		if (node.setNotNull || node.dropNotNull)
			throw new Error(
				"ClickHouse sets nullability in the type: ch.Nullable(type).",
			);
		if (node.dataTypeExpression)
			throw new Error("ClickHouse cannot convert a column with USING.");

		this.append("modify column ");
		this.visitNode(node.column);

		if (node.dataType) {
			this.append(" ");
			this.visitNode(node.dataType);
		}

		if (node.setDefault) {
			this.append(" default ");
			this.visitNode(node.setDefault);
		}

		if (node.dropDefault) this.append(" remove default");
	}

	protected override visitSetOperation(node: SetOperationNode): void {
		this.append(`${node.operator}${node.all ? " all " : " distinct "}`);
		this.visitNode(node.expression);
	}

	protected override visitOffset(node: OffsetNode): void {
		super.visitOffset(node);

		const parent = this.parentNode;

		if (parent && SelectQueryNode.is(parent) && parent.fetch)
			this.append(" rows");
	}
}
