"""No-network contract tests for the exact-path Gauge shipping adapter."""
from pathlib import Path
import os
import shutil
import subprocess
import tempfile
import unittest

class FleetTests(unittest.TestCase):
    def setUp(self):
        temp=tempfile.TemporaryDirectory(prefix='gauge-fleet-fixture-');self.addCleanup(temp.cleanup)
        self.root=Path(temp.name);(self.root/'scripts').mkdir();(self.root/'bin').mkdir()
        shutil.copy2(Path(__file__).resolve().parents[1]/'fleet',self.root/'scripts/fleet')
        (self.root/'README.md').write_text('reviewed fixture')
        stub='''#!/usr/bin/env python3
import os,sys
from pathlib import Path
args=sys.argv[1:];root=Path(os.environ['FIXTURE_ROOT']);log=root/'calls'
with log.open('a') as stream:stream.write(Path(sys.argv[0]).name+' '+' '.join(args)+'\\n')
if Path(sys.argv[0]).name=='gh':sys.exit(0)
if args[:1]==['-C']:args=args[2:]
if args[:2]==['remote','get-url']:print(os.environ.get('FIXTURE_REMOTE','https://github.com/KingMussa/gauge.git'))
elif args[:1]==['status']:
 if os.environ.get('FIXTURE_FOREIGN'):sys.stdout.buffer.write(b' M foreign.txt\\0')
 else:sys.stdout.buffer.write(b' M README.md\\0')
elif args[:1]==['rev-parse']:
 print(('b' if (root/'committed').exists() and args[-1]=='HEAD' else 'a')*40)
elif args[:1]==['diff']:sys.exit(1)
elif args[:1]==['commit']:(root/'committed').touch()
elif args[:1]==['ls-remote']:print(('c' if os.environ.get('FIXTURE_DRIFT') else 'b')*40+'\\trefs/heads/main')
'''
        for name in ['git','gh']:
            path=self.root/'bin'/name;path.write_text(stub);path.chmod(0o755)
        self.env=dict(os.environ,PATH=str(self.root/'bin')+':'+os.environ['PATH'],FIXTURE_ROOT=str(self.root))
    def run_ship(self,paths=('README.md',),**environment):
        return subprocess.run([str(self.root/'scripts/fleet'),'ship','Reviewed capture adapter','--',*paths],capture_output=True,text=True,env=dict(self.env,**environment))
    def calls(self):return (self.root/'calls').read_text() if (self.root/'calls').exists() else ''
    def test_exact_paths_ship_to_gauge_and_pin_dispatched_sha(self):
        result=self.run_ship();self.assertEqual(result.returncode,0,result.stderr)
        calls=self.calls();self.assertIn('commit -m Reviewed capture adapter -- README.md',calls)
        self.assertIn('push origin HEAD:main',calls)
        self.assertIn('gh workflow run deploy-gauge-worker.yml --repo KingMussa/alfred --ref main -f source_sha='+'b'*40,calls)
        self.assertNotIn('deploy-sites.yml',calls)
        self.assertNotIn('gh workflow run deploy-worker.yml',calls)
    def test_foreign_dirty_file_blocks_before_commit_or_push(self):
        result=self.run_ship(FIXTURE_FOREIGN='1');self.assertNotEqual(result.returncode,0)
        self.assertNotIn('commit -m',self.calls());self.assertNotIn('push origin',self.calls())
    def test_wrong_remote_is_rejected_before_staging(self):
        result=self.run_ship(FIXTURE_REMOTE='https://github.com/KingMussa/alfred.git');self.assertNotEqual(result.returncode,0)
        self.assertNotIn('add --',self.calls())
    def test_glob_or_foreign_scope_is_rejected_before_git(self):
        result=self.run_ship(paths=('src/*',));self.assertNotEqual(result.returncode,0);self.assertEqual(self.calls(),'')
    def test_remote_drift_blocks_dispatch_after_non_force_push(self):
        result=self.run_ship(FIXTURE_DRIFT='1');self.assertNotEqual(result.returncode,0)
        self.assertIn('push origin HEAD:main',self.calls());self.assertNotIn('gh workflow run',self.calls())

if __name__=='__main__':unittest.main()
