#!/usr/bin/env node
/**
 * Auto-version utility & Git hook handler for PMS.
 *
 * Behavior when invoked via Git hooks on the `main` branch:
 *   - `post-commit`: Bumps PATCH (+0.0.1) in client/package.json & server/package.json,
 *     prepends a clean International Simple Format entry to CHANGELOG.md, and amends
 *     the commit (no extra commit, no hook loop).
 *   - `post-merge`: On local merges into `main` (e.g. `git merge Development`, NOT `git pull`
 *     from origin/main), bumps PATCH (+0.0.1), prepends merged commit summaries to
 *     CHANGELOG.md, and creates a `chore(release): vX.Y.Z` commit (never rewrites merged history).
 *   - On non-`main` branches (e.g. `Development`), exits immediately without touching anything.
 *
 * Manual usage:
 *   node scripts/auto-version.mjs status
 *   node scripts/auto-version.mjs bump patch|minor|major
 *   node scripts/auto-version.mjs set <x.y.z>
 *
 * Opt-out for a single commit:
 *   SKIP_AUTO_VERSION=1 git commit -m "..."   (or include `[skip version]` in the message)
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const TARGET_BRANCH = process.env.AUTO_VERSION_BRANCH || 'main';
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const DEFAULT_ROOT = resolve(__dirname, '..');

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)$/;

const TYPE_TO_CHANGELOG_VERB = {
  feat: 'Added',
  fix: 'Fixed',
  fox: 'Fixed',
  perf: 'Improved',
  refactor: 'Changed',
  style: 'Changed',
  docs: 'Updated',
  chore: 'Updated',
  build: 'Changed',
  ci: 'Changed',
  test: 'Added',
  revert: 'Reverted',
  security: 'Improved',
};

const ACRONYMS = [
  'AI', 'ERP', 'COA', 'GL', 'API', 'KPI', 'AR', 'AP', 'UI', 'UX',
  'PDF', 'CSV', 'SQL', 'PMS', 'V6', 'NRC', 'KYC', 'CSS', 'HTML', 'JSON', 'URL', 'SSO', 'MFA', 'RBAC',
];

function runGit(args, cwd, allowFail = false) {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env },
    }).trim();
  } catch (err) {
    if (allowFail) return null;
    throw err;
  }
}

function getRepoRoot() {
  return runGit(['rev-parse', '--show-toplevel'], process.cwd(), true) || DEFAULT_ROOT;
}

function getGitDir(repoRoot) {
  const raw = runGit(['rev-parse', '--git-dir'], repoRoot, true) || '.git';
  return resolve(repoRoot, raw);
}

function getCurrentBranch(repoRoot) {
  return runGit(['symbolic-ref', '--short', 'HEAD'], repoRoot, true) || '';
}

function isGitOperationInProgress(gitDir) {
  return (
    existsSync(join(gitDir, 'rebase-merge')) ||
    existsSync(join(gitDir, 'rebase-apply')) ||
    existsSync(join(gitDir, 'CHERRY_PICK_HEAD')) ||
    existsSync(join(gitDir, 'MERGE_HEAD')) ||
    existsSync(join(gitDir, 'REVERT_HEAD'))
  );
}

function getLocalDateYMD() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseSemver(version) {
  const match = String(version || '').trim().match(SEMVER_RE);
  if (!match) return null;
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) };
}

function computeNextVersion(currentVersion, level = 'patch') {
  const parsed = parseSemver(currentVersion);
  if (!parsed) throw new Error(`Invalid semver version: "${currentVersion}"`);
  if (level === 'major') return `${parsed.major + 1}.0.0`;
  if (level === 'minor') return `${parsed.major}.${parsed.minor + 1}.0`;
  if (level === 'patch') return `${parsed.major}.${parsed.minor}.${parsed.patch + 1}`;
  if (SEMVER_RE.test(level)) return level;
  throw new Error(`Invalid bump level or version: "${level}"`);
}

function readPackageVersion(pkgPath) {
  if (!existsSync(pkgPath)) return null;
  const parsed = JSON.parse(readFileSync(pkgPath, 'utf8'));
  return parsed.version || null;
}

function updatePackageVersion(pkgPath, nextVersion) {
  if (!existsSync(pkgPath)) return false;
  const content = readFileSync(pkgPath, 'utf8');
  const updated = content.replace(
    /("version"\s*:\s*")([^"]+)(")/,
    `$1${nextVersion}$3`,
  );
  if (updated === content) return false;
  writeFileSync(pkgPath, updated, 'utf8');
  return true;
}

function normalizeAcronyms(text) {
  let result = text;
  for (const acronym of ACRONYMS) {
    const re = new RegExp(`(?<![a-zA-Z0-9._-])${acronym}(?![a-zA-Z0-9._-])`, 'gi');
    result = result.replace(re, acronym);
  }
  return result;
}

function capitalize(str) {
  if (!str) return '';
  return str.charAt(0).toUpperCase() + str.slice(1);
}

function formatCommitBullet(subject) {
  const cleaned = String(subject || '').trim().replace(/\s+/g, ' ');
  if (!cleaned) return null;
  if (/^merge\b/i.test(cleaned)) return null;
  if (/^chore\(release\):/i.test(cleaned)) return null;

  const conv = cleaned.match(/^([a-zA-Z]+)(?:\(([^)]+)\))?!?:\s*(.+)$/);
  if (conv) {
    const type = conv[1].toLowerCase();
    const scope = conv[2] ? normalizeAcronyms(capitalize(conv[2].trim())) : '';
    let desc = conv[3].trim();

    // Avoid redundant verb duplication (e.g. "Added add X" -> "Added X")
    const verb = TYPE_TO_CHANGELOG_VERB[type] || 'Updated';
    if (/^(add|added)\b/i.test(desc) && verb === 'Added') {
      desc = desc.replace(/^(add|added)\s+/i, '');
    } else if (/^(fix|fixed)\b/i.test(desc) && verb === 'Fixed') {
      desc = desc.replace(/^(fix|fixed)\s+/i, '');
    } else if (/^(update|updated)\b/i.test(desc) && verb === 'Updated') {
      desc = desc.replace(/^(update|updated)\s+/i, '');
    } else if (/^(improve|improved|optimize|optimized)\b/i.test(desc) && verb === 'Improved') {
      desc = desc.replace(/^(improve|improved|optimize|optimized)\s+/i, '');
    }

    desc = normalizeAcronyms(capitalize(desc));
    const body = scope ? `${scope}: ${desc}` : desc;
    return `- ${verb} ${body}`;
  }

  return `- Updated ${normalizeAcronyms(capitalize(cleaned))}`;
}

function prependChangelogEntry(changelogPath, nextVersion, dateStr, bullets) {
  const safeBullets = bullets.length > 0 ? bullets : ['- General Update'];
  const entry = `## v${nextVersion} - ${dateStr}\n${safeBullets.join('\n')}\n`;

  if (!existsSync(changelogPath)) {
    writeFileSync(changelogPath, `# Changelog\n\n${entry}`, 'utf8');
    return;
  }

  const content = readFileSync(changelogPath, 'utf8');
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const formattedEntry = entry.replace(/\n/g, eol);

  // Avoid duplicate heading for same version
  if (new RegExp(`^## v${nextVersion.replace(/\./g, '\\.')}\\b`, 'm').test(content)) {
    return;
  }

  const headerMatch = content.match(/^#\s+[^\r\n]+\r?\n(?:\r?\n)*/);
  if (headerMatch) {
    const prefix = headerMatch[0];
    const rest = content.slice(prefix.length);
    writeFileSync(changelogPath, `${prefix}${formattedEntry}${eol}${rest}`, 'utf8');
  } else {
    writeFileSync(changelogPath, `# Changelog${eol}${eol}${formattedEntry}${eol}${content}`, 'utf8');
  }
}

function hasUnstagedChangesOnTargets(repoRoot, relPaths) {
  const dirty = runGit(['diff', '--name-only', '--', ...relPaths], repoRoot, true) || '';
  return dirty.split(/\r?\n/).filter(Boolean);
}

function commitChangedVersion(repoRoot, revisionRange) {
  const diff = runGit(['diff', revisionRange, '--', 'client/package.json'], repoRoot, true) || '';
  return /^\+\s*"version"\s*:/m.test(diff);
}

function getTargetPaths(repoRoot) {
  return {
    clientPkg: join(repoRoot, 'client', 'package.json'),
    serverPkg: join(repoRoot, 'server', 'package.json'),
    changelog: join(repoRoot, 'CHANGELOG.md'),
    relPaths: ['client/package.json', 'server/package.json', 'CHANGELOG.md'],
  };
}

function applyBump(repoRoot, level, bullets) {
  const { clientPkg, serverPkg, changelog, relPaths } = getTargetPaths(repoRoot);
  const current = readPackageVersion(clientPkg) || readPackageVersion(serverPkg);
  if (!current) {
    throw new Error('Could not find version in client/package.json or server/package.json');
  }
  const nextVersion = computeNextVersion(current, level);
  const dateStr = getLocalDateYMD();

  updatePackageVersion(clientPkg, nextVersion);
  updatePackageVersion(serverPkg, nextVersion);
  prependChangelogEntry(changelog, nextVersion, dateStr, bullets);

  const existingRelPaths = relPaths.filter((p) => existsSync(join(repoRoot, p)));
  return { current, nextVersion, existingRelPaths };
}

function handlePostCommit(repoRoot) {
  if (process.env.SKIP_AUTO_VERSION === '1') return;

  const branch = getCurrentBranch(repoRoot);
  if (branch !== TARGET_BRANCH) return;

  const gitDir = getGitDir(repoRoot);
  if (isGitOperationInProgress(gitDir)) return;

  const subject = runGit(['log', '-1', '--format=%s'], repoRoot, true) || '';
  if (!subject) return;
  if (/^chore\(release\):/i.test(subject)) return;
  if (/^merge\b/i.test(subject)) return;
  if (/\[skip version\]/i.test(subject)) return;

  // Skip if this commit already updated client/package.json's version (e.g. --amend or manual release)
  const hasParent = runGit(['rev-parse', '--verify', 'HEAD~1'], repoRoot, true) !== null;
  if (hasParent && commitChangedVersion(repoRoot, 'HEAD~1..HEAD')) return;

  const { relPaths } = getTargetPaths(repoRoot);
  const dirtyTargets = hasUnstagedChangesOnTargets(repoRoot, relPaths);
  if (dirtyTargets.length > 0) {
    console.warn(`[auto-version] Skipped because unstaged changes exist in: ${dirtyTargets.join(', ')}`);
    return;
  }

  const bullet = formatCommitBullet(subject);
  const { current, nextVersion, existingRelPaths } = applyBump(
    repoRoot,
    'patch',
    bullet ? [bullet] : [],
  );

  runGit(['add', '--', ...existingRelPaths], repoRoot);
  execFileSync('git', ['commit', '--amend', '--no-edit', '--no-verify'], {
    cwd: repoRoot,
    stdio: 'ignore',
    env: { ...process.env, SKIP_AUTO_VERSION: '1' },
  });

  console.log(`[auto-version] ${branch}: v${current} -> v${nextVersion} (amended commit)`);
}

function handlePostMerge(repoRoot) {
  if (process.env.SKIP_AUTO_VERSION === '1') return;

  const branch = getCurrentBranch(repoRoot);
  if (branch !== TARGET_BRANCH) return;

  // Skip if HEAD is already pushed to origin/main (i.e., a normal `git pull origin main`)
  const hasOriginMain = runGit(['rev-parse', '--verify', `origin/${TARGET_BRANCH}`], repoRoot, true) !== null;
  if (hasOriginMain) {
    const isAlreadyOnRemote =
      runGit(['merge-base', '--is-ancestor', 'HEAD', `origin/${TARGET_BRANCH}`], repoRoot, true) !== null;
    if (isAlreadyOnRemote) return;
  }

  const hasOrigHead = runGit(['rev-parse', '--verify', 'ORIG_HEAD'], repoRoot, true) !== null;
  if (!hasOrigHead) return;

  const range = 'ORIG_HEAD..HEAD';
  const subjectsRaw = runGit(['log', '--no-merges', '--reverse', '--format=%s', range], repoRoot, true) || '';
  const subjects = subjectsRaw.split(/\r?\n/).filter(Boolean);
  if (subjects.length === 0) return;

  // Skip if merged commits already contain a release commit or bumped version
  if (subjects.some((s) => /^chore\(release\):/i.test(s) || /\[skip version\]/i.test(s))) return;
  if (commitChangedVersion(repoRoot, range)) return;

  const { relPaths } = getTargetPaths(repoRoot);
  const dirtyTargets = hasUnstagedChangesOnTargets(repoRoot, relPaths);
  if (dirtyTargets.length > 0) {
    console.warn(`[auto-version] Skipped after merge because unstaged changes exist in: ${dirtyTargets.join(', ')}`);
    return;
  }

  const seen = new Set();
  const bullets = [];
  for (const s of subjects) {
    const b = formatCommitBullet(s);
    if (b && !seen.has(b)) {
      seen.add(b);
      bullets.push(b);
    }
  }
  const cappedBullets =
    bullets.length > 15
      ? [...bullets.slice(0, 15), `- Updated ${bullets.length - 15} additional changes`]
      : bullets;

  const { current, nextVersion, existingRelPaths } = applyBump(repoRoot, 'patch', cappedBullets);

  runGit(['add', '--', ...existingRelPaths], repoRoot);
  execFileSync('git', ['commit', '--no-verify', '-m', `chore(release): v${nextVersion}`], {
    cwd: repoRoot,
    stdio: 'ignore',
    env: { ...process.env, SKIP_AUTO_VERSION: '1' },
  });

  console.log(`[auto-version] ${branch}: v${current} -> v${nextVersion} (created release commit after merge)`);
}

function handleStatus(repoRoot) {
  const { clientPkg, serverPkg } = getTargetPaths(repoRoot);
  const branch = getCurrentBranch(repoRoot) || '(detached)';
  const gitDir = getGitDir(repoRoot);
  const postCommitInstalled =
    existsSync(join(gitDir, 'hooks', 'post-commit')) &&
    readFileSync(join(gitDir, 'hooks', 'post-commit'), 'utf8').includes('auto-version.mjs');
  const postMergeInstalled =
    existsSync(join(gitDir, 'hooks', 'post-merge')) &&
    readFileSync(join(gitDir, 'hooks', 'post-merge'), 'utf8').includes('auto-version.mjs');

  console.log(`Branch:         ${branch} (auto-bump active on: ${TARGET_BRANCH})`);
  console.log(`Client version: ${readPackageVersion(clientPkg) || 'N/A'}`);
  console.log(`Server version: ${readPackageVersion(serverPkg) || 'N/A'}`);
  console.log(`Hooks:          post-commit=${postCommitInstalled ? 'installed' : 'not installed'}, post-merge=${postMergeInstalled ? 'installed' : 'not installed'}`);
}

function main() {
  const args = process.argv.slice(2);
  const repoRoot = getRepoRoot();

  if (args[0] === '--hook' && args[1] === 'post-commit') {
    handlePostCommit(repoRoot);
    return;
  }
  if (args[0] === '--hook' && args[1] === 'post-merge') {
    handlePostMerge(repoRoot);
    return;
  }
  if (args[0] === 'status' || args.length === 0) {
    handleStatus(repoRoot);
    return;
  }
  if (args[0] === 'bump' && args[1]) {
    const { current, nextVersion } = applyBump(repoRoot, args[1], ['- Manual Release Update']);
    console.log(`[auto-version] Bumped v${current} -> v${nextVersion} (review CHANGELOG.md before committing)`);
    return;
  }
  if (args[0] === 'set' && args[1]) {
    const { current, nextVersion } = applyBump(repoRoot, args[1], ['- Release Update']);
    console.log(`[auto-version] Set v${current} -> v${nextVersion} (review CHANGELOG.md before committing)`);
    return;
  }

  console.error('Usage: node scripts/auto-version.mjs [status | bump patch|minor|major | set x.y.z]');
  process.exit(1);
}

try {
  main();
} catch (err) {
  console.error(`[auto-version] Error: ${err?.message || err}`);
  // Never block git commits/merges on hook failure
  if (process.argv.includes('--hook')) process.exit(0);
  process.exit(1);
}
