import { SelectionNode, SelectQueryNode } from "kysely";

export function orderAfterSetOperation(node: SelectQueryNode): SelectQueryNode {
	const {
		with: withNode,
		explain,
		orderBy,
		limit,
		offset,
		fetch,
		endModifiers,
		...inner
	} = node;
	const tail = orderBy || limit || offset || fetch || endModifiers?.length;

	if (!node.setOperations?.length || !tail) return node;

	return {
		...SelectQueryNode.createFrom([inner]),
		selections: [SelectionNode.createSelectAll()],
		...(withNode && { with: withNode }),
		...(explain && { explain }),
		...(orderBy && { orderBy }),
		...(limit && { limit }),
		...(offset && { offset }),
		...(fetch && { fetch }),
		...(endModifiers && { endModifiers }),
	};
}
