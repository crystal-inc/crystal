import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const source = new URL('../append-analytics-env.py', import.meta.url).pathname;
const harness = String.raw`
import contextlib, importlib.util, io, json, os, pathlib, tempfile
from datetime import datetime, timedelta, timezone
from unittest.mock import patch
spec = importlib.util.spec_from_file_location('analytics_append', __import__('sys').argv[1])
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
now = datetime.now(timezone.utc)
config = {
 'AGENT_ACTIVITY_REPORTS_ENABLED': 'true',
 'ANALYTICS_POSTHOG_ENABLED': 'true',
 'ANALYTICS_POSTHOG_ZERO_OVERAGE_VERIFIED': 'true',
 'ANALYTICS_POSTHOG_HOST': 'https://eu.i.posthog.com',
 'ANALYTICS_POSTHOG_TOKEN': 'phc_fixture_public_token',
 'ANALYTICS_POSTHOG_MANAGEMENT_HOST': 'https://eu.posthog.com',
 'ANALYTICS_POSTHOG_MANAGEMENT_PROJECT_ID': '339913',
 'ANALYTICS_POSTHOG_MANAGEMENT_TOKEN': 'phx_fixture_private_token',
 'ANALYTICS_POSTHOG_PERIOD_START': (now-timedelta(days=1)).isoformat(),
 'ANALYTICS_POSTHOG_PERIOD_END': (now+timedelta(days=1)).isoformat(),
 'ANALYTICS_NATIVE_PERIOD_START': (now-timedelta(days=1)).isoformat(),
 'ANALYTICS_NATIVE_PERIOD_END': (now+timedelta(days=1)).isoformat(),
 'ANALYTICS_NATIVE_ZERO_OVERAGE_VERIFIED': 'true',
 'ANALYTICS_NATIVE_RAW_REPORTS_ENABLED': 'true',
 'ANALYTICS_NATIVE_ATTACHMENT_MONTHLY_BYTES': '100000000',
}
with tempfile.TemporaryDirectory(prefix='crystal-analytics-fixture-') as directory:
 target = pathlib.Path(directory)/'fixture-config'
 original = b'UNRELATED=fixture-secret-without-trailing-newline'
 target.write_bytes(original)
 target.chmod(0o600)
 payload = json.dumps(config).encode()
 stdout, stderr = io.StringIO(), io.StringIO()
 with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
  exec(__import__('textwrap').dedent(__import__('sys').argv[2]))
 assert stdout.getvalue() == '', 'must not print configuration values'
 assert stderr.getvalue() == '', 'must not print configuration values'
`;
function check(body) {
  const result = spawnSync(
    'python3',
    ['-I', '-B', '-c', harness, source, body],
    { encoding: 'utf8' },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, '');
}

test('appends one complete block and preserves every original byte without reading target', () => {
  check(String.raw`
  real_open = os.open
  import builtins
  real_builtin_open, real_io_open = builtins.open, io.open
  def forbid_read(opener):
   def guarded(path, mode='r', *args, **kwargs):
    if path == target or str(path) == str(target):
     assert 'r' not in mode and '+' not in mode, 'target opened for reading'
    return opener(path, mode, *args, **kwargs)
   return guarded
  def write_only(path, flags, *args, **kwargs):
   assert flags & os.O_ACCMODE == os.O_WRONLY
   assert flags & os.O_APPEND
   assert flags & os.O_NOFOLLOW
   assert not flags & (os.O_TRUNC | os.O_CREAT)
   return real_open(path, flags, *args, **kwargs)
  with patch.object(module.os, 'open', side_effect=write_only), patch.object(module.os, 'read', side_effect=AssertionError('read forbidden')), patch.object(builtins, 'open', side_effect=forbid_read(real_builtin_open)), patch.object(io, 'open', side_effect=forbid_read(real_io_open)):
   module.append_config(payload, target, owner_uid=os.getuid())
  expected = b'\n# Crystal analytics configuration (append-only v1)\n' + ''.join(key+'='+config[key]+'\n' for key in module.KEYS).encode()
  assert target.read_bytes() == original + expected
  assert target.stat().st_mode & 0o777 == 0o600
  `);
});

test('invalid or incomplete payloads cannot open or change the target', () => {
  check(String.raw`
  invalid = [b'{}', b'[]', b'null', b'{broken', b'\xff', b'['*2000+b']'*2000, payload + b' '*16385,
   payload[:-1] + b',"AGENT_ACTIVITY_REPORTS_ENABLED":"false"}',
   json.dumps({**config, 'DATABASE_URL':'forbidden'}).encode()]
  mutations = [
   ('AGENT_ACTIVITY_REPORTS_ENABLED', True),
   ('ANALYTICS_POSTHOG_ENABLED', 'TRUE'),
   ('ANALYTICS_POSTHOG_TOKEN', 'phc_bad\nDATABASE_URL=bad'),
   ('ANALYTICS_POSTHOG_TOKEN', 'phc_bad\x00'),
   ('ANALYTICS_POSTHOG_TOKEN', 'phc_quoted"'),
   ('ANALYTICS_POSTHOG_TOKEN', 'phc_$EXPANSION'),
   ('ANALYTICS_POSTHOG_TOKEN', 'wrong_token'),
   ('ANALYTICS_POSTHOG_MANAGEMENT_TOKEN', 'phc_public'),
   ('ANALYTICS_POSTHOG_HOST', 'https://us.i.posthog.com'),
   ('ANALYTICS_POSTHOG_MANAGEMENT_HOST', 'https://eu.posthog.com/'),
   ('ANALYTICS_POSTHOG_MANAGEMENT_PROJECT_ID', '339913;bad'),
   ('ANALYTICS_POSTHOG_PERIOD_START', '2026-02-30T00:00:00Z'),
   ('ANALYTICS_POSTHOG_PERIOD_START', '2026-11-01'),
   ('ANALYTICS_POSTHOG_PERIOD_START', (now-timedelta(hours=2)).strftime('%Y-%m-%dT%H:%M:%S')+'+00:60'),
   ('ANALYTICS_POSTHOG_PERIOD_START', config['ANALYTICS_POSTHOG_PERIOD_END']),
   ('ANALYTICS_NATIVE_PERIOD_END', '2000-01-01T00:00:00Z'),
   ('ANALYTICS_NATIVE_ATTACHMENT_MONTHLY_BYTES', '-1'),
   ('ANALYTICS_NATIVE_ATTACHMENT_MONTHLY_BYTES', '1000000001'),
   ('ANALYTICS_NATIVE_ATTACHMENT_MONTHLY_BYTES', '1e8'),
   ('ANALYTICS_NATIVE_ATTACHMENT_MONTHLY_BYTES', ' 100'),
  ]
  invalid += [json.dumps({**config,key:value}).encode() for key,value in mutations]
  for candidate in invalid:
   with patch.object(module.os, 'open', side_effect=AssertionError('invalid input opened target')):
    try:
     module.append_config(candidate, target, owner_uid=os.getuid())
    except ValueError:
     pass
    else:
     raise AssertionError('accepted invalid payload')
   assert target.read_bytes() == original
  `);
});

test('rejects a symlink, missing file, unsafe permissions and non-owner without changing bytes', () => {
  check(String.raw`
  link = pathlib.Path(directory)/'link'
  link.symlink_to(target)
  for candidate in [link, pathlib.Path(directory)/'missing']:
   try:
    module.append_config(payload, candidate, owner_uid=os.getuid())
   except (ValueError, OSError):
    pass
   else:
    raise AssertionError('accepted unsafe target')
   assert target.read_bytes() == original
  for mode, owner in [(0o644, os.getuid()), (0o600, os.getuid()+1)]:
   target.chmod(mode)
   try:
    module.append_config(payload, target, owner_uid=owner)
   except ValueError:
    pass
   else:
    raise AssertionError('accepted unsafe metadata')
   assert target.read_bytes() == original
  `);
});

test('CLI version is public and arguments cannot override the fixed target', () => {
  const version = spawnSync('python3', ['-I', '-B', source, '--version'], {
    encoding: 'utf8',
  });
  assert.equal(version.status, 0, version.stderr);
  assert.equal(version.stdout, '1\n');
  for (const args of [['/tmp/forbidden'], ['--version', 'extra']]) {
    const result = spawnSync('python3', ['-I', '-B', source, ...args], {
      input: 'phx_fixture_private_token',
      encoding: 'utf8',
    });
    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, '');
    assert.ok(!result.stderr.includes('phx_fixture_private_token'));
  }
});

test('workflow stages a private complete payload without privileged actions and cleans credentials', () => {
  const workflow = readFileSync(
    new URL(
      '../../../.github/workflows/configure-analytics.yml',
      import.meta.url,
    ),
    'utf8',
  );
  const script = workflow
    .split("          python3 -I -B - <<'PY'\n")[1]
    ?.split('\n          PY')[0]
    ?.split('\n')
    .map((line) => line.slice(10))
    .join('\n');
  assert.ok(script);
  for (const invalid of [false, true]) {
    check(String.raw`
    import subprocess, shlex, sys
    script = ${JSON.stringify(script)}
    fake_env = {**config, 'SSH_KEY':'fixture-private-key', 'KNOWN_HOSTS':'fixture-known-host', 'SSH_HOST':'fixture.example', 'SSH_USER':'deploy', 'GITHUB_RUN_ID':'12345678'}
    if ${invalid ? 'True' : 'False'}:
     fake_env['ANALYTICS_POSTHOG_TOKEN'] = 'invalid'
    calls, directories = [], []
    home = pathlib.Path(directory)/'home'
    home.mkdir(mode=0o700)
    def fake_ssh(args, **kwargs):
     calls.append((args, kwargs))
     key = pathlib.Path(args[args.index('-i')+1])
     assert key.stat().st_mode & 0o777 == 0o600
     directories.append(key.parent)
     assert 'BatchMode=yes' in args and 'StrictHostKeyChecking=yes' in args
     command = shlex.split(args[-1])
     assert command[:4] == ['python3', '-I', '-B', '-c']
     assert command[-1] == '12345678'
     remote = command[4]
     assert 'sudo' not in remote and 'systemctl' not in remote
     assert '/etc/crystal/api.env' not in remote
     assert json.loads(kwargs['input']) == config
     real_open = os.open
     def mapped_open(path, flags, *args, **kwargs):
      assert str(path) != '/etc/crystal/api.env'
      if str(path) == '/home/deploy':
       path = home
      if str(path) == 'config.json':
       assert flags & os.O_ACCMODE == os.O_WRONLY
       assert flags & os.O_EXCL and flags & os.O_NOFOLLOW
      return real_open(path, flags, *args, **kwargs)
     def execute_remote():
      with patch.object(os, 'open', side_effect=mapped_open), patch.object(sys, 'argv', ['stage', '12345678']), patch.object(sys, 'stdin', io.TextIOWrapper(io.BytesIO(kwargs['input']))):
       exec(compile(remote, '<remote-stage>', 'exec'), {'__name__':'__main__'})
     execute_remote()
     pending = home/'crystal-analytics-pending'
     staged = pending/'12345678'/'config.json'
     assert pending.stat().st_mode & 0o777 == 0o700
     assert staged.parent.stat().st_mode & 0o777 == 0o700
     assert staged.stat().st_mode & 0o777 == 0o600
     assert staged.read_bytes() == kwargs['input']
     try:
      execute_remote()
     except FileExistsError:
      pass
     else:
      raise AssertionError('existing stage overwritten')
     staged.unlink()
     staged.parent.rmdir()
     staged.parent.symlink_to(home, target_is_directory=True)
     try:
      execute_remote()
     except (ValueError, OSError):
      pass
     else:
      raise AssertionError('symlink stage accepted')
     assert not (home/'config.json').exists()
     return subprocess.CompletedProcess(args, 0, b'', b'')
    output, errors = io.StringIO(), io.StringIO()
    with patch.dict(os.environ, fake_env, clear=True), patch.object(subprocess, 'run', side_effect=fake_ssh), contextlib.redirect_stdout(output), contextlib.redirect_stderr(errors):
     try:
      exec(compile(script, '<workflow>', 'exec'), {'__name__':'__main__'})
     except SystemExit as error:
      assert ${invalid ? 'True' : 'False'} and error.code == 1
     else:
      assert not ${invalid ? 'True' : 'False'}
    assert len(calls) == ${invalid ? '0' : '1'}
    assert all(not path.exists() for path in directories)
    assert config['ANALYTICS_POSTHOG_MANAGEMENT_TOKEN'] not in output.getvalue()+errors.getvalue()
    if calls:
     assert '/home/deploy/crystal-analytics-pending/12345678/config.json' in output.getvalue()
    `);
  }
});
