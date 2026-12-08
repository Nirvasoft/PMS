#!/usr/bin/env node
/**
 * Installs PMS auto-version Git hooks (post-commit & post-merge) into `.git/hooks/`
 * while preserving any existing hooks (such as `generate-daily-activity.mjs`).
 *
 * Usage: node scripts/install-hooks.mjs
 */

import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const START_MARKER = '# >>> PMS-AUTO-VERSION-START >>>';
const END_MARKER = '# <<< PMS-AUTO-VERSION-END <<<';

function getRepoRoot() {
  return execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
}

function getHooksDir(repoRoot) {
  const gitDir = execFileSync('git', ['rev-parse', '--git-dir'], { cwd: repoRoot, encoding: 'utf8' }).trim();
  return join(resolve(repoRoot, gitDir), 'hooks');
}

function buildSnippet(hookName) {
  return [
    START_MARKER,
    `REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null)"`,
    `if [ -n "$REPO_ROOT" ] && [ -f "$REPO_ROOT/scripts/auto-version.mjs" ] && command -v node >/dev/null 2>&1; then`,
    `  node "$REPO_ROOT/scripts/auto-version.mjs" --hook ${hookName}`,
    `fi`,
    END_MARKER,
  ].join('\n');
}

function installHook(hooksDir, hookName) {
  const hookPath = join(hooksDir, hookName);
  const snippet = buildSnippet(hookName);

  if (!existsSync(hookPath)) {
    writeFileSync(hookPath, `#!/bin/sh\n${snippet}\nexit 0\n`, 'utf8');
  } else {
    let content = readFileSync(hookPath, 'utf8').replace(/\r\n/g, '\n');
    const blockRe = new RegExp(`${START_MARKER}[\\s\\S]*?${END_MARKER}\\n?`, 'g');
    content = content.replace(blockRe, '');

    // Insert right after the shebang so auto-version runs BEFORE daily-activity generation
    if (content.startsWith('#!')) {
      const firstNewline = content.indexOf('\n');
      const shebang = firstNewline >= 0 ? content.slice(0, firstNewline + 1) : `${content}\n`;
      const rest = firstNewline >= 0 ? content.slice(firstNewline + 1) : '';
      content = `${shebang}${snippet}\n${rest}`;
    } else {
      content = `#!/bin/sh\n${snippet}\n${content}`;
    }
    writeFileSync(hookPath, content, 'utf8');
  }

  try {
    chmodSync(hookPath, 0o755);
  } catch {
    // Ignore on Windows filesystems without POSIX mode bits
  }
  console.log(`Installed auto-version hook in ${hookPath}`);
}

const repoRoot = getRepoRoot();
const hooksDir = getHooksDir(repoRoot);
mkdirSync(hooksDir, { recursive: true });
installHook(hooksDir, 'post-commit');
installHook(hooksDir, 'post-merge');
