import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const root = join(__dirname, "../..");
const read = (file: string): string => readFileSync(join(root, file), "utf8");
const { version } = JSON.parse(read("package.json")) as { version: string };
const spec = `iobroker.owncircle@${version}`;
const file = `iobroker.owncircle-${version}.tgz`;
const tag = `v${version}`;

/** Stand-ins for `npm` and `gh`: they log their call and answer as the environment says */
const FAKES = {
	npm: `#!/usr/bin/env bash
echo "npm $*" >> "$CALLS"
case "$1" in
view) [[ -n "$ON_NPM" ]] && { echo "${version}"; exit 0; }; echo "npm error code E404" >&2; exit 1 ;;
pack) echo "from npm" > "${file}" ;;
publish) [[ -z "$PUBLISH_ERROR" ]] || { echo "$PUBLISH_ERROR" >&2; exit 1; } ;;
esac
`,
	gh: `#!/usr/bin/env bash
echo "gh $*" >> "$CALLS"
if [[ "$2" == view ]]; then [[ -n "$HAS_RELEASE" ]]; fi
`,
};

describe("publishing a release", () => {
	let dir: string;

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), "owncircle-release-"));
		for (const [name, script] of Object.entries(FAKES)) {
			writeFileSync(join(dir, name), script);
			chmodSync(join(dir, name), 0o755);
		}
		writeFileSync(join(dir, "package.json"), read("package.json"));
		writeFileSync(join(dir, file), "packed here\n");
	});
	afterEach(() => rmSync(dir, { recursive: true, force: true }));

	function publish(env: { ON_NPM?: string; HAS_RELEASE?: string; PUBLISH_ERROR?: string } = {}) {
		const calls = join(dir, "calls");
		writeFileSync(calls, "");
		const { status } = spawnSync("bash", [join(root, ".github/scripts/publish-release.sh")], {
			cwd: dir,
			env: { PATH: `${dir}${delimiter}${process.env.PATH}`, CALLS: calls, GITHUB_REF_NAME: tag, ...env },
		});
		return { status, calls: readFileSync(calls, "utf8").trim().split("\n") };
	}

	const attached = () => readFileSync(join(dir, file), "utf8");
	const create = `gh release create ${tag} ./${file} --verify-tag --title ${tag} --generate-notes`;

	it("publishes the file to npm and attaches the same file to a new release", () => {
		const { status, calls } = publish();

		expect(status).toBe(0);
		expect(calls).toEqual([`npm view ${spec} version`, `npm publish ./${file}`, `gh release view ${tag}`, create]);
		expect(attached()).toBe("packed here\n");
	});

	it("does not publish a version again, but attaches the file npm serves", () => {
		const { status, calls } = publish({ ON_NPM: "1" });

		expect(status).toBe(0);
		expect(calls).toEqual([`npm view ${spec} version`, `npm pack ${spec}`, `gh release view ${tag}`, create]);
		expect(attached()).toBe("from npm\n");
	});

	it("goes on if npm refuses a version that it does not show yet", () => {
		const { status, calls } = publish({
			PUBLISH_ERROR: `npm error You cannot publish over the previously published versions: ${version}.`,
		});

		expect(status).toBe(0);
		expect(calls).toContain(create);
	});

	it("stops without a release if publishing fails for another reason", () => {
		const { status, calls } = publish({ PUBLISH_ERROR: "npm error code ENEEDAUTH" });

		expect(status).not.toBe(0);
		expect(calls.filter(call => call.startsWith("gh "))).toEqual([]);
	});

	it("completes a release that exists already", () => {
		const { status, calls } = publish({ ON_NPM: "1", HAS_RELEASE: "1" });

		expect(status).toBe(0);
		expect(calls.slice(2)).toEqual([
			`gh release view ${tag}`,
			`gh release upload ${tag} ./${file} --clobber`,
			// a run that broke off while creating the release leaves a draft behind
			`gh release edit ${tag} --draft=false`,
		]);
	});
});

describe("release workflow", () => {
	const workflow = read(".github/workflows/release.yml");
	const [head, jobs] = workflow.split("\njobs:\n");
	/** The text of each job by its name */
	const job = Object.fromEntries(
		jobs.split(/^(?= {2}\S)/m).map(text => [text.slice(2, text.indexOf(":")), text] as const),
	);

	it("lets only the job that publishes identify itself to npm", () => {
		expect(head).not.toContain("id-token");
		expect(Object.keys(job).filter(name => job[name].includes("id-token: write"))).toEqual(["publish"]);
		// installing dependencies runs their scripts, so it stays out of that job
		expect(job.publish).not.toMatch(/npm (ci|install(?! -g npm@))/);
	});

	it("uses no token or secret for npm", () => {
		expect(workflow).not.toMatch(/NPM_TOKEN|NODE_AUTH_TOKEN|secrets\.|_authToken|registry-url/);
	});

	it("publishes with an npm that knows trusted publishing", () => {
		expect(job.publish).toContain("npm install -g npm@^11.5.1");
		expect(job.publish).toContain("bash .github/scripts/publish-release.sh");
	});

	it("tests before it packs, and publishes the packed file", () => {
		expect(job.package).toContain("needs: test");
		expect(job.package).toContain("npm pack");
		expect(job.package).toContain("actions/upload-artifact@");
		expect(job.publish).toContain("needs: package");
		expect(job.publish).toContain("actions/download-artifact@");
		expect(job.publish).not.toContain("npm pack");
	});
});

describe("installation instructions", () => {
	const readme = read("README.md");

	it("install the current version from npm", () => {
		const installs = readme.match(/^iobroker url .*$/gm);
		expect(new Set(installs)).toEqual(new Set([`iobroker url ${spec}`]));
		expect(readme).not.toContain("releases/download");
	});

	it("have a changelog entry and news for the current version", () => {
		const { common } = JSON.parse(read("io-package.json")) as { common: { news: Record<string, unknown> } };
		expect(version).not.toBe("0.2.0");
		expect(readme).toContain(`### ${version}\n`);
		expect(common.news).toHaveProperty([version]);
	});
});
