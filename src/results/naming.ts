import {
	AliasNode,
	IdentifierNode,
	ReferenceNode,
	type RootOperationNode,
	SelectAllNode,
	SelectQueryNode,
	TableNode,
} from "kysely";
import type { Row } from "./decode.ts";

export interface ResultNaming {
	readonly prefixes: readonly string[];
	readonly aliases: ReadonlySet<string>;
	readonly exact: ReadonlyMap<string, string>;
}

const NO_NAMING: ResultNaming = {
	prefixes: [],
	aliases: new Set(),
	exact: new Map(),
};

function namesOf(table: TableNode): string[] {
	const { schema, identifier } = table.table;

	return schema
		? [identifier.name, `${schema.name}.${identifier.name}`]
		: [identifier.name];
}

function sourcePrefixes(sources: readonly unknown[]): string[] {
	return sources.flatMap((source) => {
		if (
			AliasNode.is(source as AliasNode) &&
			IdentifierNode.is((source as AliasNode).alias)
		) {
			return [((source as AliasNode).alias as IdentifierNode).name];
		}

		return TableNode.is(source as TableNode)
			? namesOf(source as TableNode)
			: [];
	});
}

export function resultNaming(node: RootOperationNode): ResultNaming {
	if (!SelectQueryNode.is(node)) return NO_NAMING;

	const sources = [
		...(node.from?.froms ?? []),
		...(node.joins ?? []).map((join) => join.table),
	];

	if (sources.length < 2) return NO_NAMING;

	const prefixes = new Set<string>();
	const aliases = new Set<string>();
	const exact = new Map<string, string>();

	for (const { selection } of node.selections ?? []) {
		if (AliasNode.is(selection) && IdentifierNode.is(selection.alias)) {
			aliases.add(selection.alias.name);
		} else if (SelectAllNode.is(selection)) {
			for (const prefix of sourcePrefixes(sources)) prefixes.add(prefix);
		} else if (ReferenceNode.is(selection) && selection.table) {
			const tables = namesOf(selection.table);

			if (SelectAllNode.is(selection.column)) {
				for (const name of tables) prefixes.add(name);
			} else {
				const column = selection.column.column.name;

				for (const name of tables) exact.set(`${name}.${column}`, column);
			}
		}
	}

	return { prefixes: [...prefixes], aliases, exact };
}

export function resultKeys(
	names: readonly string[],
	naming: ResultNaming,
): string[] {
	const prefixes = naming.prefixes
		.toSorted((a, b) => b.length - a.length)
		.map((prefix) => `${prefix}.`);

	return names.map((name) => {
		if (naming.aliases.has(name)) return name;

		const exact = naming.exact.get(name);

		if (exact !== undefined) return exact;

		const prefix = prefixes.find(
			(candidate) =>
				name.startsWith(candidate) && name.length > candidate.length,
		);

		return prefix ? name.slice(prefix.length) : name;
	});
}

export function renameRow(
	row: Row,
	names: readonly string[],
	keys: readonly string[],
): Row {
	return Object.fromEntries(
		names.map((name, index) => [keys[index], row[name]]),
	);
}
