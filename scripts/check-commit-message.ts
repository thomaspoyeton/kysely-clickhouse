import { readFileSync } from "node:fs";

export const COMMIT_TYPES = [
	"build",
	"chore",
	"ci",
	"docs",
	"feat",
	"fix",
	"perf",
	"refactor",
	"revert",
	"style",
	"test",
] as const;

const MAX_LINE_LENGTH = 100;

const HEADER =
	/^(?<type>[^(!:\s]+)(?:\((?<scope>[^()\r\n]*)\))?!?: (?<subject>.*)$/;

const SCISSORS = /^# -+ >8 -+$/m;

const GENERATED_MESSAGES = [
	/^((Merge pull request)|(Merge (.*?) into (.*?)|(Merge branch (.*?)))(?:\r?\n)*$)/m,
	/^(Merge tag (.*?))(?:\r?\n)*$/m,
	/^(R|r)evert (.*)/,
	/^(R|r)eapply (.*)/,
	/^(amend|fixup|squash)!/,
	/^v?\d+\.\d+\.\d+(-[\w.]+)?\s*$/,
	/^(Merged (.*?)(in|into) (.*)|Merged PR (.*): (.*))/,
	/^Merge remote-tracking branch(\s*)(.*)/,
	/^Automatic merge(.*)/,
	/^Auto-merged (.*?) into (.*)/,
];

export function stripGitComments(message: string): string {
	const beforeScissors = message.split(SCISSORS)[0] ?? "";

	return beforeScissors
		.split("\n")
		.filter((line) => !line.startsWith("#"))
		.join("\n")
		.trimEnd();
}

function hasCaseForbiddenInSubject(subject: string): boolean {
	const letters = subject.replace(/[^\p{L}]/gu, "");

	if (letters === "") return false;

	return letters === letters.toUpperCase() || /^\p{Lu}/u.test(subject);
}

export function findProblems(rawMessage: string): string[] {
	if (GENERATED_MESSAGES.some((pattern) => pattern.test(rawMessage))) {
		return [];
	}

	const [header = "", ...body] = rawMessage.split("\n");
	const problems: string[] = [];

	if (header !== header.trim()) {
		problems.push("the header starts or ends with whitespace");
	}

	if (header.length > MAX_LINE_LENGTH) {
		problems.push(`the header is longer than ${MAX_LINE_LENGTH} characters`);
	}

	const match = HEADER.exec(header.trimStart());

	if (!match?.groups) {
		problems.push(
			'the header does not match "<type>(<scope>): <subject>", such as "fix(api): reject empty reports"',
		);
	} else {
		const { type = "", subject = "" } = match.groups;

		if (type !== type.toLowerCase()) {
			problems.push(`the type "${type}" is not lower case`);
		}

		if (!(COMMIT_TYPES as readonly string[]).includes(type.toLowerCase())) {
			problems.push(
				`the type "${type}" is not one of ${COMMIT_TYPES.join(", ")}`,
			);
		}

		if (subject.trim() === "") problems.push("the subject is empty");
		if (subject.endsWith(".")) problems.push("the subject ends with a period");

		if (hasCaseForbiddenInSubject(subject)) {
			problems.push(
				"the subject starts with a capital letter or is in upper case",
			);
		}
	}

	body.forEach((line, index) => {
		if (line.length > MAX_LINE_LENGTH) {
			problems.push(
				`line ${index + 2} is longer than ${MAX_LINE_LENGTH} characters`,
			);
		}
	});

	return problems;
}

interface LabeledMessage {
	label: string;
	message: string;
}

function messagesInRange(from: string, to: string): LabeledMessage[] {
	const result = Bun.spawnSync([
		"git",
		"log",
		"--format=%h%x00%B%x1e",
		`${from}..${to}`,
	]);

	if (result.exitCode !== 0) {
		throw new Error(result.stderr.toString());
	}

	return result.stdout
		.toString()
		.split("\x1e")
		.map((entry) => entry.replace(/^\n/, ""))
		.filter((entry) => entry.includes("\0"))
		.map((entry) => {
			const [label = "", message = ""] = entry.split("\0");

			return { label, message: message.trimEnd() };
		});
}

function optionValue(argv: string[], name: string): string | undefined {
	const index = argv.indexOf(name);

	return index === -1 ? undefined : argv[index + 1];
}

async function readMessages(argv: string[]): Promise<LabeledMessage[]> {
	const editFile = optionValue(argv, "--edit");

	if (editFile !== undefined) {
		const message = stripGitComments(readFileSync(editFile, "utf8"));

		return [{ label: "commit message", message }];
	}

	const from = optionValue(argv, "--from");
	const to = optionValue(argv, "--to");

	if (from !== undefined && to !== undefined) return messagesInRange(from, to);

	const message = (await Bun.stdin.text()).trimEnd();

	return [{ label: "message", message }];
}

export async function run(argv: string[]): Promise<number> {
	let failed = false;

	for (const { label, message } of await readMessages(argv)) {
		const problems = findProblems(message);

		if (problems.length === 0) continue;
		failed = true;
		console.error(`${label}: ${message.split("\n")[0]}`);
		for (const problem of problems) console.error(`  - ${problem}`);
	}

	if (failed) {
		console.error(
			"\nCommit messages follow Conventional Commits. Refer to https://www.conventionalcommits.org/.",
		);
	}

	return failed ? 1 : 0;
}

if (import.meta.main) {
	process.exit(await run(Bun.argv.slice(2)));
}
