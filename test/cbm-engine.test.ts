import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'bun:test';
import { BreadboardEngine, CBM_INSTALL_COMMAND } from '@breadboard/core';

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function makeTempGitRepo(): { repo: string; profile: string } {
  const repo = mkdtempSync(join(tmpdir(), 'breadboard-cbm-repo-'));
  const profile = mkdtempSync(join(tmpdir(), 'breadboard-cbm-profile-'));
  temporaryDirectories.push(repo, profile);

  mkdirSync(join(repo, 'src'), { recursive: true });
  writeFileSync(
    join(repo, 'src', 'math.ts'),
    'export const PI = 3.14;\nexport function add(a: number, b: number): number {\n  return a + b;\n}\n',
  );
  writeFileSync(
    join(repo, 'src', 'app.ts'),
    "import { add, PI } from './math';\nexport function run(): number {\n  return add(1, PI);\n}\n",
  );
  writeFileSync(join(repo, 'README.md'), '# Demo repo\n\nSee `src/app.ts`.\n');
  writeFileSync(join(repo, 'package.json'), '{"name":"demo"}\n');

  execFileSync('git', ['init', '-q'], { cwd: repo });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repo });
  execFileSync('git', ['add', '.'], { cwd: repo });
  execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: repo });

  return { repo, profile };
}

describe('BreadboardEngine (CBM integration)', () => {
  test('indexes a workspace into isolated plugin storage, filters to code files, excludes Variable, and hydrates from SQLite', async () => {
    const probeEngine = new BreadboardEngine({ dataRoot: join(tmpdir(), 'breadboard-probe') });
    const env = await probeEngine.checkEnvironment();
    probeEngine.dispose();
    if (!env.cbmAvailable) {
      // Skip live binary test only when codebase-memory-mcp is not installed.
      return;
    }

    const { repo, profile } = makeTempGitRepo();
    const dataRoot = join(profile, 'data', 'breadboard');

    const engine1 = new BreadboardEngine({ dataRoot });
    try {
      const state = await engine1.getWorkspaceState(repo, { wait: true });
      expect(state.status).toBe('ready');
      expect(state.environment.cbmAvailable).toBe(true);
      expect(state.graph).not.toBeNull();

      const graph = state.graph!;
      const files = graph.rails.flatMap((r) => r.sections.flatMap((s) => s.pins.map((p) => p.filePath))).sort();
      expect(files).toEqual(['src/app.ts', 'src/math.ts']);

      // Variable `PI` is excluded; functions `add` and `run` are present.
      const mathPin = graph.rails
        .flatMap((r) => r.sections.flatMap((s) => s.pins))
        .find((p) => p.filePath === 'src/math.ts')!;
      expect(mathPin.symbols.map((s) => s.label)).toEqual(['add']);

      // Directed file wire src/app.ts -> src/math.ts and symbol wire run -> add.
      expect(graph.edges.map((e) => [e.source, e.target])).toEqual([['src/app.ts', 'src/math.ts']]);
      expect(graph.symbolEdges.length).toBeGreaterThanOrEqual(1);

      // Target repository must remain completely clean (no .codebase-memory or DB files).
      expect(existsSync(join(repo, '.codebase-memory'))).toBe(false);
      const gitStatus = execFileSync('git', ['status', '--porcelain'], { cwd: repo, encoding: 'utf-8' }).trim();
      expect(gitStatus).toBe('');
    } finally {
      engine1.dispose();
    }

    // A brand-new engine instance should hydrate directly from the cached CBM SQLite DB without re-indexing.
    const engine2 = new BreadboardEngine({ dataRoot });
    try {
      const hydrated = await engine2.getWorkspaceState(repo, { autoIndex: false, wait: false });
      expect(hydrated.status).toBe('ready');
      expect(hydrated.graph?.stats.fileCount).toBe(2);
      expect(hydrated.graph?.stats.edgeCount).toBe(1);
    } finally {
      engine2.dispose();
    }

    // If CBM later disappears, refreshing reports missing_cbm while keeping the last hydrated graph visible.
    const engineMissingAfterCache = new BreadboardEngine({
      dataRoot,
      detectEnvironment: async () => ({
        cbmPath: null,
        cbmAvailable: false,
        cbmVersion: null,
        gitAvailable: true,
        error: `codebase-memory-mcp binary not found. Install it with: ${CBM_INSTALL_COMMAND}`,
      }),
    });
    try {
      const staleReady = await engineMissingAfterCache.getWorkspaceState(repo, { autoIndex: false, wait: false });
      expect(staleReady.status).toBe('ready');
      expect(staleReady.graph?.stats.fileCount).toBe(2);

      const afterRefresh = await engineMissingAfterCache.refreshWorkspace(repo, { wait: true });
      expect(afterRefresh.status).toBe('missing_cbm');
      expect(afterRefresh.environment.cbmAvailable).toBe(false);
      expect(afterRefresh.error).toContain(CBM_INSTALL_COMMAND);
      expect(afterRefresh.graph?.stats.fileCount).toBe(2);
    } finally {
      engineMissingAfterCache.dispose();
    }
  }, 30_000);

  test('reports missing_cbm when codebase-memory-mcp is not installed and recovers on refresh', async () => {
    const { repo, profile } = makeTempGitRepo();
    const dataRoot = join(profile, 'data', 'breadboard');

    let probeCount = 0;
    const engine = new BreadboardEngine({
      dataRoot,
      detectEnvironment: async () => {
        probeCount += 1;
        return {
          cbmPath: null,
          cbmAvailable: false,
          cbmVersion: null,
          gitAvailable: true,
          error: `codebase-memory-mcp binary not found. Install it with: ${CBM_INSTALL_COMMAND}`,
        };
      },
    });

    try {
      const initial = await engine.getWorkspaceState(repo, { wait: true });
      expect(initial.status).toBe('missing_cbm');
      expect(initial.environment.cbmAvailable).toBe(false);
      expect(initial.environment.cbmPath).toBeNull();
      expect(initial.graph).toBeNull();
      expect(initial.error).toContain(CBM_INSTALL_COMMAND);
      expect(probeCount).toBe(1);

      // Refresh forces a fresh environment probe rather than using the cached result.
      const rechecked = await engine.refreshWorkspace(repo, { wait: true });
      expect(rechecked.status).toBe('missing_cbm');
      expect(probeCount).toBe(2);
    } finally {
      engine.dispose();
    }
  });

  test('nests Python class methods under their owning class via CBM DEFINES_METHOD', async () => {
    const probeEngine = new BreadboardEngine({ dataRoot: join(tmpdir(), 'breadboard-probe') });
    const env = await probeEngine.checkEnvironment();
    probeEngine.dispose();
    if (!env.cbmAvailable) {
      return;
    }

    const repo = mkdtempSync(join(tmpdir(), 'breadboard-cbm-py-'));
    const profile = mkdtempSync(join(tmpdir(), 'breadboard-cbm-py-profile-'));
    temporaryDirectories.push(repo, profile);
    const dataRoot = join(profile, 'data', 'breadboard');

    writeFileSync(
      join(repo, 'ops.py'),
      [
        'class AddTrait:',
        '    def poll(self):',
        '        return True',
        '    def execute(self):',
        '        return 1',
        '',
        'class AddRule:',
        '    class Helper:',
        '        def run(self):',
        '            return 2',
        '    def execute(self):',
        '        return 3',
        '',
        'def register():',
        '    return None',
        '',
      ].join('\n'),
    );

    const engine = new BreadboardEngine({ dataRoot });
    try {
      const state = await engine.getWorkspaceState(repo, { wait: true });
      expect(state.status).toBe('ready');
      const opsPin = state.graph!.rails
        .flatMap((r) => r.sections.flatMap((s) => s.pins))
        .find((p) => p.filePath === 'ops.py')!;
      expect(opsPin.symbols.map((s) => [s.label, s.parentLabel ?? null])).toEqual([
        ['AddRule', null],
        ['execute', 'AddRule'],
        ['AddRule.Helper', null],
        ['run', 'AddRule.Helper'],
        ['AddTrait', null],
        ['execute', 'AddTrait'],
        ['poll', 'AddTrait'],
        ['register', null],
      ]);
    } finally {
      engine.dispose();
    }
  }, 30_000);

  test('attributes per-symbol diff statuses and auto-refreshes CBM when working-tree files drift', async () => {
    const probeEngine = new BreadboardEngine({ dataRoot: join(tmpdir(), 'breadboard-probe') });
    const env = await probeEngine.checkEnvironment();
    probeEngine.dispose();
    if (!env.cbmAvailable) {
      return;
    }

    const { repo, profile } = makeTempGitRepo();
    const dataRoot = join(profile, 'data', 'breadboard');

    const initialMath = [
      'export function add(a: number, b: number): number {',
      '  return a + b;',
      '}',
      '',
      'export function sub(a: number, b: number): number {',
      '  return a - b;',
      '}',
      '',
    ].join('\n');
    writeFileSync(join(repo, 'src', 'math.ts'), initialMath);
    execFileSync('git', ['add', 'src/math.ts'], { cwd: repo });
    execFileSync('git', ['commit', '-q', '-m', 'add sub'], { cwd: repo });

    const engine = new BreadboardEngine({ dataRoot });
    try {
      // Initial Map index on clean HEAD.
      const mapState = await engine.getWorkspaceState(repo, { wait: true });
      expect(mapState.status).toBe('ready');

      // Edit `sub`, add `mul`, and create an untracked file without committing or calling Refresh.
      const editedMath = [
        'export function add(a: number, b: number): number {',
        '  return a + b;',
        '}',
        '',
        'export function sub(a: number, b: number): number {',
        '  const diff = a - b;',
        '  return diff;',
        '}',
        '',
        'export function mul(a: number, b: number): number {',
        '  return a * b;',
        '}',
        '',
      ].join('\n');
      writeFileSync(join(repo, 'src', 'math.ts'), editedMath);
      writeFileSync(
        join(repo, 'src', 'extra.ts'),
        'export function hello(): string {\n  return "hi";\n}\n',
      );

      // Opening Diff mode detects working-tree drift, refreshes CBM, and tags each symbol.
      const diffState = await engine.getWorkspaceState(repo, {
        graphKind: 'diff',
        wait: true,
      });
      expect(diffState.status).toBe('ready');
      expect(diffState.diff?.status).toBe('ready');

      const pins = diffState.graph!.rails.flatMap((r) => r.sections.flatMap((s) => s.pins));
      const mathPin = pins.find((p) => p.filePath === 'src/math.ts')!;
      const extraPin = pins.find((p) => p.filePath === 'src/extra.ts')!;
      const appPin = pins.find((p) => p.filePath === 'src/app.ts')!;

      expect(mathPin.diffStatus).toBe('modified');
      expect(Object.fromEntries(mathPin.symbols.map((s) => [s.label, s.diffStatus]))).toEqual({
        add: 'unchanged',
        mul: 'added',
        sub: 'modified',
      });
      expect(extraPin.diffStatus).toBe('added');
      expect(Object.fromEntries(extraPin.symbols.map((s) => [s.label, s.diffStatus]))).toEqual({
        hello: 'added',
      });
      expect(appPin.diffStatus).toBe('unchanged');
      expect(appPin.symbols.every((s) => s.diffStatus === 'unchanged')).toBe(true);

      // Reverting working-tree edits also triggers drift refresh and removes stale symbols/files.
      writeFileSync(join(repo, 'src', 'math.ts'), initialMath);
      unlinkSync(join(repo, 'src', 'extra.ts'));

      const revertedState = await engine.getWorkspaceState(repo, {
        graphKind: 'diff',
        wait: true,
      });
      expect(revertedState.status).toBe('ready');
      const revertedPins = revertedState.graph!.rails.flatMap((r) =>
        r.sections.flatMap((s) => s.pins),
      );
      expect(revertedPins.find((p) => p.filePath === 'src/extra.ts')).toBeUndefined();
      const revertedMath = revertedPins.find((p) => p.filePath === 'src/math.ts')!;
      expect(revertedMath.diffStatus).toBe('unchanged');
      expect(revertedMath.symbols.map((s) => [s.label, s.diffStatus])).toEqual([
        ['add', 'unchanged'],
        ['sub', 'unchanged'],
      ]);
    } finally {
      engine.dispose();
    }
  }, 60_000);
});
