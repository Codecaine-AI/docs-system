import importlib.util
import json
from pathlib import Path
import plistlib
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('install_background', Path(__file__).with_name('install-background.py'))
installer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(installer)


class BackgroundInstallRollbackTest(unittest.TestCase):
    def test_failed_registration_removes_candidate_and_restores_previous_install(self):
        for upgrade in (False, True):
            with self.subTest(upgrade=upgrade), tempfile.TemporaryDirectory(dir=Path.home()) as root:
                home = Path(root)
                state = home / 'state'
                signing = home / 'config/signing.json'
                plist = home / 'launch/jobs.plist'
                app = home / 'Applications/Codecaine Docs.app'
                app.parent.mkdir()
                state.mkdir()
                signing.parent.mkdir()
                signing.write_text(json.dumps({'identity': 'a' * 40, 'keychain': 'synthetic'}))
                runtimes = {name: home / name for name in ('bun', 'node')}
                for runtime in runtimes.values():
                    runtime.write_text('synthetic runtime')
                current = state / 'background-current.mjs'
                if upgrade:
                    (app / 'Contents').mkdir(parents=True)
                    (app / 'Contents/Info.plist').write_bytes(plistlib.dumps({'CFBundleIdentifier': installer.LABEL}))
                    (app / 'old').write_text('prior bundle')
                    current.write_text('prior build')
                    plist.parent.mkdir()
                    plist.write_text('prior launch job')

                def fake_run(args, **options):
                    command = Path(args[0]).name
                    if command == 'clang':
                        Path(args[args.index('-o') + 1]).write_text('candidate app')
                    elif command == 'bun' and 'build' in args:
                        Path(args[args.index('--outfile') + 1]).write_text('candidate build')
                    elif command == 'launchctl' and args[1] in ('bootstrap', 'print') and options.get('capture_output'):
                        return subprocess.CompletedProcess(args, 1, '', 'synthetic registration failure')
                    elif command not in ('bun', 'node', 'codesign', 'launchctl'):
                        raise AssertionError(f'Unexpected command {args}')
                    return subprocess.CompletedProcess(args, 0)

                with (
                    patch.multiple(installer, APP=app, STATE=state, SIGNING=signing, PLIST=plist),
                    patch.object(sys, 'argv', ['install-background.py']),
                    patch.object(installer.shutil, 'which', side_effect=lambda name: str(runtimes[name])),
                    patch.object(installer.subprocess, 'run', side_effect=fake_run),
                    patch.object(installer.socket, 'socket') as socket,
                    patch.object(installer, 'request', side_effect=AssertionError('Unexpected network request')),
                ):
                    socket.return_value.__enter__.return_value.connect_ex.return_value = 1
                    with self.assertRaisesRegex(SystemExit, 'synthetic registration failure'):
                        installer.main()

                self.assertEqual(app.exists(), upgrade)
                self.assertEqual(current.exists(), upgrade)
                self.assertEqual(plist.exists(), upgrade)
                self.assertFalse((state / 'background.json').exists())
                if upgrade:
                    self.assertEqual((app / 'old').read_text(), 'prior bundle')
                    self.assertEqual(current.read_text(), 'prior build')
                    self.assertEqual(plist.read_text(), 'prior launch job')
                backup, = (state / 'install-backups').iterdir()
                failed_launcher = backup / 'Failed Codecaine Docs.app/Contents/MacOS/CodecaineDocs'
                self.assertEqual(failed_launcher.read_text(), 'candidate app')


if __name__ == '__main__':
    unittest.main()
