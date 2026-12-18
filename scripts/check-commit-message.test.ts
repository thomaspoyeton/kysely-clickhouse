import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findProblems, stripGitComments } from "./check-commit-message.ts";

const SCRIPT = join(import.meta.dir, "check-commit-message.ts");

describe("messages that pass", () => {
	test.each([
		"feat: add the report endpoint",
		"fix(api): reject empty reports",
		"feat!: drop the v1 routes",
		"feat(api)!: drop the v1 routes",
		"chore(main): release 0.1.0",
		"docs: add the README, contribution guide and release guide",
		"feat: add API keys",
		"feat: add x\n\nWhy it matters.\n\nBREAKING CHANGE: y is gone",
	])("%s", (message) => {
		expect(findProblems(message)).toEqual([]);
	});
});

describe("generated messages that are skipped", () => {
	test.each([
		"Merge branch 'main' into feature",
		"Merge pull request #3 from acme/feature",
		'Revert "feat: add x"',
		"fixup! feat: add x",
		"1.2.3",
	])("%s", (message) => {
		expect(findProblems(message)).toEqual([]);
	});
});

describe("messages that fail", () => {
	test.each([
		["no type", "add the report endpoint", "does not match"],
		["no space after the colon", "feat:add x", "does not match"],
		["an unknown type", "feature: add x", 'the type "feature" is not one of'],
		["an upper-case type", "Feat: add x", 'the type "Feat" is not lower case'],
		["an empty subject", "feat: ", "the subject is empty"],
		["a full stop", "feat: add x.", "the subject ends with a period"],
		["a capital first letter", "feat: Add x", "starts with a capital letter"],
		["a proper noun first", "feat: TypeScript 7 support", "capital letter"],
		["an upper-case subject", "feat: ADD X", "upper case"],
		["leading whitespace", " feat: add x", "starts or ends with whitespace"],
		["a long header", `feat: ${"x".repeat(95)}`, "header is longer than 100"],
		[
			"a long body line",
			`feat: add x\n\n${"x".repeat(101)}`,
			"line 3 is longer",
		],
	])("%s", (_, message, problem) => {
		expect(findProblems(message).join("\n")).toContain(problem);
	});
});

describe("stripGitComments", () => {
	test("drops comment lines and everything after the scissors line", () => {
		const message = [
			"feat: add x",
			"",
			"# Please enter the commit message",
			"Body line.",
			"# ------------------------ >8 ------------------------",
			"diff --git a/x b/x",
		].join("\n");

		expect(stripGitComments(message)).toBe("feat: add x\n\nBody line.");
	});
});

describe("command line", () => {
	let folder: string;

	afterEach(() => rmSync(folder, { recursive: true, force: true }));

	function check(args: string[], stdin?: string) {
		const result = Bun.spawnSync(["bun", SCRIPT, ...args], {
			cwd: folder,
			stdin: stdin === undefined ? undefined : new TextEncoder().encode(stdin),
		});

		return { exitCode: result.exitCode, stderr: result.stderr.toString() };
	}

	function git(...args: string[]): string {
		const result = Bun.spawnSync(
			[
				"git",
				"-c",
				"user.name=Test",
				"-c",
				"user.email=test@example.com",
				"-c",
				"commit.gpgsign=false",
				...args,
			],
			{ cwd: folder },
		);

		if (result.exitCode !== 0) throw new Error(result.stderr.toString());

		return result.stdout.toString().trim();
	}

	test("reads the message from stdin", () => {
		folder = mkdtempSync(join(tmpdir(), "check-commit-message-"));
		expect(check([], "feat: add x\n").exitCode).toBe(0);

		const result = check([], "Added x\n");

		expect(result.exitCode).toBe(1);
		expect(result.stderr).toContain("message: Added x");
	});

	test("reads the file given to --edit, without its comments", () => {
		folder = mkdtempSync(join(tmpdir(), "check-commit-message-"));

		const file = join(folder, "COMMIT_EDITMSG");

		writeFileSync(file, "fix: handle x\n# Please enter the commit message\n");
		expect(check(["--edit", file]).exitCode).toBe(0);
	});

	test("checks every commit between --from and --to", () => {
		folder = mkdtempSync(join(tmpdir(), "check-commit-message-"));
		git("init", "--quiet");
		git("commit", "--quiet", "--allow-empty", "-m", "chore: start");

		const base = git("rev-parse", "HEAD");

		git("commit", "--quiet", "--allow-empty", "-m", "feat: add x");
		git("commit", "--quiet", "--allow-empty", "-m", "Updated stuff");

		const result = check(["--from", base, "--to", "HEAD"]);

		expect(result.exitCode).toBe(1);
		expect(result.stderr).toContain(": Updated stuff");
		expect(result.stderr).not.toContain("feat: add x");
		expect(result.stderr).not.toContain("chore: start");
	});
});
