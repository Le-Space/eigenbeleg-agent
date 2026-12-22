#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// What .github/workflows/release.yml does to the repository for a release,
// as plain functions with tests (scripts/test/release.test.js) instead of
// shell in a workflow:
//
//   node scripts/release.js next <bump> [version]   the version to release: the given one, else
//                                                   counted up from the highest vX.Y.Z tag
//   node scripts/release.js apply <version>         the version into the product's manifests and
//                                                   package-lock.json, "## [Unreleased]" dated
//   node scripts/release.js notes <version>         that version's CHANGELOG section (release notes)
//
// The product's version is the one of apps/* (API, page, agent, CLI): one
// image, one number. GET /, /health, /openapi.json and /llms.txt read it from
// apps/api/package.json, the page's footer from apps/web/package.json. The
// building blocks in packages/* keep their own versions: the apps pin them
// exactly, and they are versioned as blocks, not as this service.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** The manifests that carry the product's version, relative to the repository. */
export const MANIFESTS = ['apps/api/package.json', 'apps/web/package.json', 'apps/agent/package.json', 'apps/cli/package.json'];

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

/** @param {string} v */
export const isVersion = (v) => SEMVER.test(String(v));

/**
 * The highest vX.Y.Z among the tags, without the v; '0.0.0' when there is none.
 * @param {string[]} tags
 */
export function lastVersion(tags) {
	const parsed = tags
		.map((t) => /^v(\d+)\.(\d+)\.(\d+)$/.exec(t.trim()))
		.filter((m) => m !== null)
		.map((m) => [Number(m[1]), Number(m[2]), Number(m[3])]);
	parsed.sort((a, b) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2]);
	return parsed.length ? parsed[0].join('.') : '0.0.0';
}

/**
 * @param {string} last 'X.Y.Z'
 * @param {'patch' | 'minor' | 'major' | string} bump
 */
export function bumped(last, bump) {
	const m = SEMVER.exec(last);
	if (!m) throw new Error(`Not a version: ${last}`);
	const [major, minor, patch] = [Number(m[1]), Number(m[2]), Number(m[3])];
	if (bump === 'major') return `${major + 1}.0.0`;
	if (bump === 'minor') return `${major}.${minor + 1}.0`;
	if (bump === 'patch') return `${major}.${minor}.${patch + 1}`;
	throw new Error(`Not a bump: ${bump} (patch, minor or major)`);
}

/**
 * The version to release: the given one, else the last tag counted up. Never one that is not
 * above the last tag, so a release cannot go back in number.
 * @param {{ tags: string[], bump: string, version?: string }} o
 */
export function nextVersion({ tags, bump, version = '' }) {
	const last = lastVersion(tags);
	const next = version.trim() || bumped(last, bump);
	if (!isVersion(next)) throw new Error(`Not a version: ${next}`);
	if (tags.map((t) => t.trim()).includes(`v${next}`)) throw new Error(`v${next} exists already`);
	if (lastVersion([`v${next}`, `v${last}`]) !== next || next === last) throw new Error(`v${next} is not above the last release v${last}`);
	return next;
}

/**
 * A manifest with the new version and otherwise byte for byte as it was: only the top-level
 * "version" line changes, so a hand-formatted manifest is not rewritten.
 * @param {string} text package.json as it is
 * @param {string} version
 */
export function withVersion(text, version) {
	const out = text.replace(/^([ \t]+"version":\s*")[^"]*(")/m, `$1${version}$2`);
	if (out === text && JSON.parse(text).version !== version) throw new Error('package.json has no "version" line');
	if (JSON.parse(out).version !== version) throw new Error('package.json: the first "version" line is not the top-level one');
	return out;
}

/**
 * package-lock.json with the new version on the workspaces named (their "packages" entries).
 * @param {string} text
 * @param {string[]} workspaces e.g. ['apps/api']
 * @param {string} version
 */
export function lockWithVersion(text, workspaces, version) {
	const lock = JSON.parse(text);
	for (const w of workspaces) {
		if (!lock.packages?.[w]) throw new Error(`package-lock.json has no entry ${w}`);
		lock.packages[w].version = version;
	}
	return JSON.stringify(lock, null, 2) + '\n';
}

/**
 * The CHANGELOG with "## [Unreleased]" turned into this version's dated section, and an empty
 * "## [Unreleased]" above it. Refuses an Unreleased section with nothing in it: a release says
 * what changed.
 * @param {string} text
 * @param {string} version
 * @param {string} date YYYY-MM-DD
 */
export function datedChangelog(text, version, date) {
	const at = /^## \[Unreleased\][^\n]*\n/m.exec(text);
	if (!at) throw new Error('CHANGELOG.md has no "## [Unreleased]" section');
	if (new RegExp(`^## \\[${version.replace(/\./g, '\\.')}\\]`, 'm').test(text)) throw new Error(`CHANGELOG.md has a section [${version}] already`);
	const rest = text.slice(at.index + at[0].length);
	const end = rest.search(/^## \[/m);
	const body = (end === -1 ? rest : rest.slice(0, end)).trim();
	if (!body) throw new Error('"## [Unreleased]" in CHANGELOG.md is empty: write what this release changes first');
	return text.slice(0, at.index) + `## [Unreleased]\n\n## [${version}] – ${date}\n` + rest;
}

/**
 * One version's section of the CHANGELOG, without its heading: the GitHub release's notes.
 * @param {string} text
 * @param {string} version
 */
export function releaseNotes(text, version) {
	const lines = text.split('\n');
	const start = lines.findIndex((l) => l.startsWith(`## [${version}]`));
	if (start === -1) throw new Error(`CHANGELOG.md has no section [${version}]`);
	const out = [];
	for (const l of lines.slice(start + 1)) {
		if (/^## \[/.test(l)) break;
		out.push(l);
	}
	return out.join('\n').trim() + '\n';
}

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const write = (f, s) => writeFileSync(new URL(`../${f}`, import.meta.url), s);

/** @param {string[]} argv */
function main([cmd, ...args]) {
	if (cmd === 'next') {
		const [bump = 'patch', version = ''] = args;
		const tags = execFileSync('git', ['tag', '--list', 'v*'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
		process.stdout.write(nextVersion({ tags, bump, version }) + '\n');
	} else if (cmd === 'apply') {
		const [version] = args;
		if (!isVersion(version)) throw new Error(`Not a version: ${version}`);
		const date = new Date().toISOString().slice(0, 10);
		// The CHANGELOG first: an empty Unreleased stops before any manifest is touched.
		write('CHANGELOG.md', datedChangelog(read('CHANGELOG.md'), version, date));
		for (const f of MANIFESTS) write(f, withVersion(read(f), version));
		write('package-lock.json', lockWithVersion(read('package-lock.json'), MANIFESTS.map((f) => f.replace(/\/package\.json$/, '')), version));
	} else if (cmd === 'notes') {
		process.stdout.write(releaseNotes(read('CHANGELOG.md'), args[0]));
	} else {
		throw new Error('usage: release.js next <bump> [version] | apply <version> | notes <version>');
	}
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
	try {
		main(process.argv.slice(2));
	} catch (e) {
		process.stderr.write(`::error::${e instanceof Error ? e.message : e}\n`);
		process.exit(1);
	}
}
