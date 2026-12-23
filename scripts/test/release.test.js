// SPDX-License-Identifier: AGPL-3.0-or-later
// The release (issue #71): what scripts/release.js does to the repository, and the files the
// release relies on – the CHANGELOG, the workflows and deploy/compose.yaml.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MANIFESTS, bumped, datedChangelog, lastVersion, lockWithVersion, nextVersion, releaseNotes, withVersion } from '../release.js';

const read = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');

test('the last release is the highest vX.Y.Z tag, by number', () => {
	assert.equal(lastVersion([]), '0.0.0');
	assert.equal(lastVersion(['v0.2.0', 'v0.10.0', 'v0.9.3', 'foo', 'v1.0.0-rc.1']), '0.10.0');
});

test('counts up patch, minor and major; anything else is refused', () => {
	assert.equal(bumped('0.3.0', 'patch'), '0.3.1');
	assert.equal(bumped('0.3.7', 'minor'), '0.4.0');
	assert.equal(bumped('0.3.7', 'major'), '1.0.0');
	assert.throws(() => bumped('0.3.0', 'huge'), /Not a bump/);
});

test('the next version: counted up, or the given one, never back and never twice', () => {
	const tags = ['v0.2.0', 'v0.3.0'];
	assert.equal(nextVersion({ tags, bump: 'minor' }), '0.4.0');
	assert.equal(nextVersion({ tags, bump: 'patch', version: '1.0.0' }), '1.0.0');
	assert.throws(() => nextVersion({ tags, bump: 'patch', version: '0.3.0' }), /exists already/);
	assert.throws(() => nextVersion({ tags, bump: 'patch', version: '0.2.5' }), /not above/);
	assert.throws(() => nextVersion({ tags, bump: 'patch', version: 'v1.0.0' }), /Not a version/);
	assert.throws(() => nextVersion({ tags, bump: 'patch', version: '1.0' }), /Not a version/);
});

test('a manifest gets the version and is otherwise left as it was', () => {
	assert.equal(withVersion('{\n  "name": "a",\n  "version": "0.1.0",\n  "bin": { "a": "./a.js" }\n}\n', '0.4.0'), '{\n  "name": "a",\n  "version": "0.4.0",\n  "bin": { "a": "./a.js" }\n}\n');
	assert.equal(withVersion('{\n\t"version": "0.1.0"\n}', '0.4.0'), '{\n\t"version": "0.4.0"\n}');
	assert.throws(() => withVersion('{\n  "name": "a"\n}\n', '0.4.0'), /no "version"/);
});

test('package-lock.json gets the version on the workspaces named, nothing else', () => {
	const lock = JSON.stringify({ packages: { '': { name: 'root' }, 'apps/api': { version: '0.3.0' }, 'packages/pipeline': { version: '0.1.0' } } });
	const out = JSON.parse(lockWithVersion(lock, ['apps/api'], '0.4.0'));
	assert.equal(out.packages['apps/api'].version, '0.4.0');
	assert.equal(out.packages['packages/pipeline'].version, '0.1.0');
	assert.throws(() => lockWithVersion(lock, ['apps/nope'], '0.4.0'), /no entry apps\/nope/);
});

test('the CHANGELOG: Unreleased becomes the dated version, a new empty Unreleased above it', () => {
	const log = '# Changelog\n\n## [Unreleased]\n\n### Fixed\n\n- a thing\n\n## [0.3.0] – 2026-12-08\n\n- older\n';
	const out = datedChangelog(log, '0.4.0', '2026-12-22');
	assert.equal(out, '# Changelog\n\n## [Unreleased]\n\n## [0.4.0] – 2026-12-22\n\n### Fixed\n\n- a thing\n\n## [0.3.0] – 2026-12-08\n\n- older\n');
	assert.equal(releaseNotes(out, '0.4.0'), '### Fixed\n\n- a thing\n');
	assert.equal(releaseNotes(out, '0.3.0'), '- older\n');
	assert.throws(() => releaseNotes(out, '9.9.9'), /no section/);
});

test('the CHANGELOG: a release with nothing under Unreleased, or twice, is refused', () => {
	assert.throws(() => datedChangelog('## [Unreleased]\n\n## [0.3.0] – x\n', '0.4.0', '2026-12-22'), /empty/);
	assert.throws(() => datedChangelog('# Changelog\n', '0.4.0', '2026-12-22'), /no "## \[Unreleased\]"/);
	assert.throws(() => datedChangelog('## [Unreleased]\n\n- a\n\n## [0.4.0] – x\n', '0.4.0', '2026-12-22'), /already/);
});

test('CHANGELOG.md has an Unreleased section, and the release script reads every section', () => {
	const log = read('CHANGELOG.md');
	assert.match(log, /^## \[Unreleased\]$/m);
	for (const [, v] of log.matchAll(/^## \[(\d+\.\d+\.\d+)\] – \d{4}-\d{2}-\d{2}$/gm)) assert.ok(releaseNotes(log, v).trim(), `section ${v} is empty`);
});

test('the product manifests exist and are what release.yml commits', () => {
	const release = read('.github/workflows/release.yml');
	for (const f of MANIFESTS) {
		assert.match(JSON.parse(read(f)).version, /^\d+\.\d+\.\d+$/, f);
		assert.ok(release.includes(f), `release.yml does not add ${f}`);
	}
	// The API's version is what GET / and /llms.txt name, the page's what its footer names.
	assert.ok(MANIFESTS.includes('apps/api/package.json') && MANIFESTS.includes('apps/web/package.json'));
});

test('compose runs the release image :stable for both services, never :main', () => {
	const compose = read('deploy/compose.yaml');
	const images = [...compose.matchAll(/^ {4}image: (\S+)$/gm)].map((m) => m[1]).filter((i) => i.includes('eigenbeleg-agent'));
	assert.deepEqual(images, ['ghcr.io/le-space/eigenbeleg-agent:${EIGENBELEG_TAG:-stable}', 'ghcr.io/le-space/eigenbeleg-agent:${EIGENBELEG_TAG:-stable}']);
	assert.doesNotMatch(compose, /eigenbeleg-agent:main/);
	for (const service of ['eigenbeleg', 'eigenbeleg-market']) assert.match(compose, new RegExp(`^  ${service}:\\n {4}(# [^\\n]*\\n {4})?image: ghcr\\.io/le-space/eigenbeleg-agent:\\$\\{EIGENBELEG_TAG:-stable\\}$`, 'm'), service);
});

test('the workflows: a release tests before it tags, deploys the tag, and :stable moves only there', () => {
	const release = read('.github/workflows/release.yml');
	const deploy = read('.github/workflows/deploy.yml');
	const image = read('.github/workflows/image.yml');
	assert.match(release, /^ {2}tag:\n {4}needs: test$/m);
	assert.match(release, /uses: \.\/\.github\/workflows\/test\.yml/);
	assert.match(release, /uses: \.\/\.github\/workflows\/deploy\.yml/);
	assert.match(read('.github/workflows/test.yml'), /^ {2}workflow_call:/m);
	assert.match(deploy, /merge-base --is-ancestor/);
	assert.match(deploy, /:stable/);
	// image.yml publishes :main and a tag per commit, never :stable
	assert.doesNotMatch(image, /\}\}:stable/);
	assert.doesNotMatch(deploy, /^ {2}push:/m);
});

test('the workflows: every pushed image is attested, by a pinned action; gitleaks runs pinned by checksum', () => {
	const deploy = read('.github/workflows/deploy.yml');
	const image = read('.github/workflows/image.yml');
	const release = read('.github/workflows/release.yml');
	for (const [name, wf] of [['deploy.yml', deploy], ['image.yml', image]]) {
		// the action by commit SHA, never by a moving tag
		assert.match(wf, /uses: actions\/attest-build-provenance@[0-9a-f]{40} # v\d/, `${name} attests, pinned`);
		assert.match(wf, /subject-digest: \$\{\{ steps\.push\.outputs\.digest \}\}/, `${name} attests the pushed digest`);
		assert.match(wf, /id-token: write/, `${name} may sign`);
		assert.match(wf, /attestations: write/, `${name} may store the attestation`);
	}
	// deploy.yml runs as release.yml's reusable workflow: the caller grants the same
	assert.match(release, /^ {2}deploy:\n(?: {4}.*\n)*? {6}id-token: write\n {6}attestations: write$/m);
	// the release image is attested before :stable moves to it
	assert.ok(deploy.indexOf('Attest build provenance') < deploy.indexOf('Move :stable to it'));
	const secrets = read('.github/workflows/secrets.yml');
	assert.match(secrets, /GITLEAKS_SHA256: [0-9a-f]{64}$/m);
	assert.match(secrets, /sha256sum -c -/);
	assert.match(secrets, /--config \.gitleaks\.toml/);
	assert.doesNotMatch(secrets, /secrets\./);
});
