import { ClickHouseError } from "../errors.ts";
import { type Row, rowDecoder } from "../results/decode.ts";
import { type ResultNaming, renameRow, resultKeys } from "../results/naming.ts";

export const STREAM_FORMAT = "JSONCompactEachRowWithNamesAndTypes";

async function* lines(
	response: Response,
	signal: AbortSignal | undefined,
): AsyncGenerator<string> {
	const decoder = new TextDecoder();
	let buffer = "";

	try {
		for await (const bytes of response.body ?? []) {
			buffer += decoder.decode(bytes, { stream: true });

			let newline = buffer.indexOf("\n");

			while (newline !== -1) {
				yield buffer.slice(0, newline);
				buffer = buffer.slice(newline + 1);
				newline = buffer.indexOf("\n");
			}
		}
	} catch (error) {
		if (signal?.aborted) throw signal.reason;

		throw new ClickHouseError(
			`ClickHouse closed the stream before the end of the result: ${String(error)}`,
			{
				status: response.status,
				cause: error,
			},
		);
	}

	buffer += decoder.decode();

	if (buffer !== "") yield buffer;
}

async function errorInStream(
	first: string,
	rest: AsyncGenerator<string>,
	response: Response,
) {
	const text = [first];

	for await (const line of rest) text.push(line);

	return ClickHouseError.fromResponse(text.join("\n"), response);
}

export async function* streamRows(
	response: Response,
	naming: ResultNaming,
	signal: AbortSignal | undefined,
): AsyncGenerator<Row> {
	const reader = lines(response, signal);
	let names: string[] | undefined;
	let keys: string[] = [];
	let decode: ((row: Row) => Row) | undefined;

	for await (const line of reader) {
		if (line === "") continue;

		let values: unknown[];

		try {
			values = JSON.parse(line);
		} catch {
			throw await errorInStream(line, reader, response);
		}

		if (!names) {
			names = values as string[];
			keys = resultKeys(names, naming);
		} else if (!decode) {
			const types = values as string[];
			const columns = names.map((name, index) => ({
				name,
				type: types[index] ?? "",
			}));

			decode = rowDecoder(columns);
		} else {
			const columns = names;
			const row = decode(
				Object.fromEntries(columns.map((name, index) => [name, values[index]])),
			);

			yield renameRow(row, columns, keys);
		}
	}
}
