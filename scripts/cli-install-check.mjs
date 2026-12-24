// Really installs both official CLIs through the app's own installer code, then finds them the way the app does.
// It changes the machine: only for a disposable one (CI). No sign-in, no AI request.
import assert from 'node:assert/strict';
import { installCli } from '../electron/cli-install.ts';
import { ClaudeCode } from '../electron/claude-code.ts';
import { CodexCliProvider } from '../electron/providers/codex-cli.ts';

if (process.env.CI !== 'true') { console.error('Refused: this installs software. It runs in CI only.'); process.exit(1); }
const accounts = { codex: () => new CodexCliProvider(true).account(), claude: () => new ClaudeCode().account(AbortSignal.timeout(120_000)) };
for (const kind of ['codex', 'claude']) {
  await installCli(kind, AbortSignal.timeout(10 * 60_000));
  // Installed, signed, new enough and accepting every option; only the sign-in is missing.
  await assert.rejects(accounts[kind](), (error) => { assert.ok(['CLI_LOGIN_REQUIRED', 'CLI_AUTH_FAILED'].includes(error.code), `${kind}: ${error.code}`); return true; });
  console.log(`PASS ${kind} installed and recognised`);
}
