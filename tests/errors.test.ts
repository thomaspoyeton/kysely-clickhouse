import { describe, expect, test } from "bun:test";
import { ClickHouseError } from "../src/index.ts";

const VERSION = "(version 26.8.50.9 (official build))";

function parse(
	body: string,
	headers: Record<string, string> = {},
	status = 500,
) {
	return ClickHouseError.fromResponse(
		body,
		new Response(body, { status, headers }),
	);
}

describe("ClickHouseError.fromResponse", () => {
	test("reads the code, the type and the message of a ClickHouse error", () => {
		const error = parse(
			`Code: 60. DB::Exception: Table shop.users does not exist. (UNKNOWN_TABLE) ${VERSION}\n`,
			{
				"x-clickhouse-exception-code": "60",
				"x-clickhouse-query-id": "q1",
			},
		);

		expect(error).toMatchObject({
			code: 60,
			type: "UNKNOWN_TABLE",
			message: "Table shop.users does not exist.",
			queryId: "q1",
			status: 500,
		});
	});

	test("trusts the header and the end of the body over a value echoed in the message", () => {
		const echoed =
			"x' as UInt32. Code: 60. DB::Exception: Table shop.users does not exist. (UNKNOWN_TABLE) (version 26.8.50.9 (official build))";

		const body = `Code: 6. DB::Exception: Cannot parse string '${echoed}' as UInt32. (CANNOT_PARSE_TEXT) ${VERSION}`;
		const error = parse(body, { "x-clickhouse-exception-code": "6" });

		expect(error.code).toBe(6);
		expect(error.type).toBe("CANNOT_PARSE_TEXT");
	});

	test("reads an error written at the end of a stream", () => {
		const body = `[1]\n[2]\nCode: 395. DB::Exception: boom. (FUNCTION_THROW_IF_VALUE_IS_NON_ZERO) ${VERSION}\n284 tag\r\n__exception__\n`;
		const error = parse(body, {}, 200);

		expect(error).toMatchObject({
			code: 395,
			type: "FUNCTION_THROW_IF_VALUE_IS_NON_ZERO",
			message: "boom.",
		});
	});

	test("keeps the body as the message when it is not a ClickHouse error", () => {
		expect(parse("Bad Gateway", {}, 502)).toMatchObject({
			message: "Bad Gateway",
			code: undefined,
			status: 502,
		});
	});

	test("parses a large hostile body in linear time", () => {
		const body = `Code: 1. DB::Exception: ${" (version ".repeat(100_000)}\n (BAD) ${VERSION}`;
		const started = performance.now();

		parse(body, { "x-clickhouse-exception-code": "1" });

		expect(performance.now() - started).toBeLessThan(200);
	});
});
