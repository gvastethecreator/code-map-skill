#!/usr/bin/env python3
"""Observable source analysis, graph queries, and publication regressions."""
from __future__ import annotations
import copy
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
SCRIPTS = Path(__file__).resolve().parent
sys.path.insert(0, str(SCRIPTS))
import generate_repository_map as generator
import codemap_tool as tool
import codemap_publish as publication
from codemap_common import CodemapError
from codemap_artifacts import read_generation, write_views, validate_directory
from codemap_model import impact, semantic_diff
GIT_ENV = {f'GIT_{role}_{field}': value for role in ('AUTHOR','COMMITTER') for field,value in [('NAME','codemap-test'),('EMAIL','codemap-test@example.com')]}
def run(command, cwd):
    result = subprocess.run(command, cwd=cwd, capture_output=True, text=True, encoding='utf-8', env={**os.environ, **GIT_ENV})
    if result.returncode: raise AssertionError(result.stderr or result.stdout)
    return result.stdout
def init_repo(root, files):
    for relative, content in files.items():
        path = root / relative; path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding='utf-8')
    run(['git','init'], root); run(['git','add','-A'], root); run(['git','commit','-m','seed'], root)
    return root
def generate_model(repo): return generator.generate(repo, '2026-09-06T00:00:00Z')
def links(model, kind='imports'): return {(e['from'], e['to']) for e in model['edges'] if e['type']==kind}
class CodemapToolTests(unittest.TestCase):
    def test_stage_review_publish_and_required_artifact_integrity(self):
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {'src/app.py':'def main():\n    return 1\n'})
            result=tool.build_and_publish(repo)
            target=repo/'docs/codemap'; staging=target/'.staging'
            self.assertEqual(result['published'], [])
            self.assertFalse((target/'codemap.json').exists())
            self.assertEqual(len(result['review']),5)
            self.assertTrue(validate_directory(repo,staging)['html'])
            self.assertIn('## Modules',(staging/'codemap.md').read_text())
            tool.publish_staging(repo,staging,target)
            self.assertFalse(tool.status_report(repo)['stale'])
            bypass=subprocess.run([sys.executable,'-B',str(SCRIPTS/'codemap_tool.py'),'render','--repo',str(repo),'--json','docs/codemap/codemap.json','--output','docs/codemap/codemap.html'],capture_output=True,text=True)
            self.assertNotEqual(bypass.returncode,0)
            self.assertIn('staging',bypass.stdout)
            (target/'codemap.html').write_text('modified')
            with self.assertRaisesRegex(CodemapError,'hash'): read_generation(target)
            self.assertIn('artifact-integrity',tool.status_report(repo)['reasons'])
    def test_comments_strings_shadowing_and_types_do_not_create_runtime_calls(self):
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {
                'a.ts':'// import { fake } from "./missing";\nconst text = "require(\'./missing\')";\nimport type {Thing} from "./b";\nimport {run} from "./b";\nfunction shadow(run: any) { run(); }\nfunction live() { run(); }\n',
                'b.ts':'export interface Thing {}\nexport function run() {}\n'})
            model,_=generate_model(repo)
            self.assertEqual(links(model),{('a.ts','b.ts')})
            calls=[e for e in model['edges'] if e['type']=='calls']
            self.assertEqual(len(calls),1)
            self.assertEqual(calls[0]['evidence']['locations'][0]['start_line'],6)
            self.assertEqual(calls[0]['evidence_count'],1)
            self.assertTrue(any(e.get('type_only') for e in model['edges']))
    def test_alias_resolution_and_missing_local_reference_are_explicit(self):
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {'tsconfig.json':'{"extends":"./tsconfig.base.json"}', 'tsconfig.base.json':'{"compilerOptions":{"baseUrl":".","paths":{"@/*":["src/*"], /* alias */},}}', 'src/a.ts':'import {run} from "@/b";\nimport "./missing";\nrun();', 'src/b.ts':'export function run() {}'})
            model,_=generator.generate(repo,'2026-09-06T00:00:00Z',scopes=['src'])
            self.assertIn(('src/a.ts','src/b.ts'),links(model))
            self.assertIn(('src/a.ts','src/b.ts'),links(model,'calls'))
            self.assertEqual(model['coverage']['status'],'partial')
            self.assertTrue(any(g['reference']=='./missing' for g in model['coverage']['unresolved_references']))
    def test_untracked_content_staging_and_tracked_policy(self):
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {'a.py':'def run(): pass\n'})
            tool.build_and_publish(repo,publish=True)
            (repo/'b.py').write_text('import a\n')
            self.assertEqual(tool.status_report(repo)['new_modules'],['b.py'])
            tool.build_and_publish(repo,publish=True)
            run(['git','add','b.py'],repo)
            self.assertFalse(tool.status_report(repo)['stale'])
            (repo/'c.py').write_text('import b\n')
            model,_=generator.generate(repo,'2026-09-06T00:00:00Z',inventory='tracked')
            self.assertIn('c.py', model['coverage']['omitted_untracked'])
            self.assertNotIn('c.py',{n['id'] for n in model['nodes']})
            (repo/'a.py').write_text('def run(): return 2\n')
            self.assertIn('a.py',tool.status_report(repo)['changed_modules'])
    def test_schema_analyzer_and_config_changes_require_rebuild(self):
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {'a.py':'def run(): pass\n'})
            tool.build_and_publish(repo,publish=True)
            with patch.object(tool,'analyzer_signature',return_value={'changed':True}):
                self.assertTrue(tool.status_report(repo)['analyzer_changed'])
            (repo/'docs/codemap/config.json').write_text('{"boundaries":{".":"Core"}}')
            self.assertTrue(tool.status_report(repo)['configuration_changed'])
            lock=repo/'docs/codemap/codemap.lock'; data=json.loads(lock.read_text()); data['schema_version']=1; lock.write_text(json.dumps(data))
            self.assertTrue(tool.status_report(repo)['schema_changed'])
    def test_source_validation_rejects_forged_evidence_even_with_valid_hashes(self):
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {'a.py':'import b\n','b.py':'def run(): pass\n'})
            model,_=generate_model(repo)
            model['edges'][0]['evidence']['locations'][0]['symbol']='made up'
            staging=repo/'docs/codemap/.staging'; write_views(repo,staging,model)
            with self.assertRaisesRegex(CodemapError,'syntax-backed'): validate_directory(repo,staging)
            model,_=generate_model(repo); model['coverage']['analyzed_files']=999
            write_views(repo,staging,model)
            with self.assertRaisesRegex(CodemapError,'coverage'): validate_directory(repo,staging)
            model,_=generate_model(repo); model['inventory']['files'][0]['digest']='forged'
            write_views(repo,staging,model)
            with self.assertRaisesRegex(CodemapError,'inventory records'): validate_directory(repo,staging)
    def test_failed_third_replace_restores_all_four_previous_files(self):
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {'a.py':'def run(): pass\n'})
            tool.build_and_publish(repo,publish=True); target=repo/'docs/codemap'
            previous={n:(target/n).read_bytes() for n in publication.ARTIFACTS}
            (repo/'a.py').write_text('def run(): return 2\n'); tool.build_and_publish(repo)
            original=publication.os.replace
            def failing(source,destination):
                if str(source).endswith('codemap.html.next'): raise OSError('injected third replacement failure')
                return original(source,destination)
            with patch.object(publication.os,'replace',side_effect=failing):
                with self.assertRaisesRegex(CodemapError,'restored'): tool.publish_staging(repo,target/'.staging',target)
            self.assertEqual(previous,{n:(target/n).read_bytes() for n in publication.ARTIFACTS})
            read_generation(target)
    def test_interrupted_publication_is_unreadable_until_recovery(self):
        class Crash(BaseException): pass
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {'a.py':'def run(): pass\n'})
            tool.build_and_publish(repo,publish=True); target=repo/'docs/codemap'
            previous={n:(target/n).read_bytes() for n in publication.ARTIFACTS}
            (repo/'a.py').write_text('def run(): return 2\n'); tool.build_and_publish(repo)
            original=publication.os.replace
            def crashing(source,destination):
                if str(source).endswith('codemap.html.next'): raise Crash()
                return original(source,destination)
            with patch.object(publication.os,'replace',side_effect=crashing):
                with self.assertRaises(Crash): tool.publish_staging(repo,target/'.staging',target)
            with self.assertRaisesRegex(CodemapError,'incomplete'): read_generation(target)
            self.assertEqual(publication.recover(target)['generation'],'previous')
            self.assertEqual(previous,{n:(target/n).read_bytes() for n in publication.ARTIFACTS})
            with publication.WriterLock(target):
                with self.assertRaisesRegex(CodemapError,'writer'): publication.recover(target)
    def test_transitive_impact_test_evidence_and_real_call_flow(self):
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {'main.py':'from service import run\nif __name__ == "__main__":\n    run()\n', 'service.py':'from store import save\ndef run():\n    save()\n', 'store.py':'def save(): pass\n','tests/test_service.py':'from service import run\ndef test_run(): run()\n'})
            model,_=generate_model(repo)
            result=impact(model,['store.py'],depth=3)
            self.assertTrue(any(p['path']==['store.py','service.py','main.py'] for p in result['paths']))
            self.assertIn('tests/test_service.py',[t['path'] for t in result['tests']])
            self.assertTrue(any(f['steps']==['main.py','service.py','store.py'] for f in model['flows']))
            config=repo/'docs/codemap/config.json'; config.parent.mkdir(parents=True)
            flow=model['flows'][0]; config.write_text(json.dumps({'flows':[{'id':'reviewed-flow','trigger':flow['trigger'],'trigger_path':flow['trigger_path'],'steps':flow['steps'],'note':'Reviewed intent'}]}))
            annotated,_=generate_model(repo); self.assertEqual(annotated['flows'][0]['id'],'reviewed-flow')
            (repo/'service.py').write_text('def run(): pass\n')
            changed,_=generate_model(repo)
            self.assertTrue(any('annotation' in g['reason'] for g in changed['coverage']['unresolved_references']))
            self.assertIn('reviewed-flow',config.read_text())
    def test_full_hierarchy_and_semantic_diff_ignore_timestamps(self):
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {f'src/m{i}.py':'def run(): pass\n' for i in range(25)})
            model,_=generate_model(repo)
            self.assertEqual(len(model['nodes']),25)
            self.assertEqual(len(next(g for g in model['hierarchy'] if g['id']=='src')['children']),25)
            same=copy.deepcopy(model); same['generated_at']='different'
            self.assertFalse(semantic_diff(model,same)['changed'])
            (repo/'src/m0.py').write_text('from . import m1\n'); (repo/'src/m1.py').write_text('from . import m0\n')
            changed,_=generate_model(repo)
            self.assertEqual(len(semantic_diff(model,changed)['new_cycles']),1)
    def test_manifests_and_document_links_have_distinct_evidence(self):
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {'package.json':'{"main":"src/index.js"}', 'src/index.js':'export function boot() {}', 'README.md':'See src/index.js\n','skills/a/SKILL.md':'Uses beta.\n','skills/b/SKILL.md':'See [a](../a/SKILL.md).\n'})
            model,_=generate_model(repo)
            self.assertIn(('package.json','src/index.js'),links(model,'reads'))
            self.assertIn(('skills/b/SKILL.md','skills/a/SKILL.md'),links(model,'reads'))
            self.assertNotIn(('skills/a/SKILL.md','skills/b/SKILL.md'),links(model,'reads'))
            self.assertNotIn('README.md',{loc['path'] for e in model['edges'] for loc in e['evidence']['locations']})
    def test_unsupported_and_docs_only_inventory_are_not_claimed_complete(self):
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {'src/app.vue':'<template>Hello</template>'})
            model,_=generate_model(repo); self.assertEqual(model['coverage']['status'],'partial')
            self.assertEqual(model['coverage']['analyzed_files'],0)
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {'README.md':'# Notes\n'})
            model,summary=generate_model(repo); self.assertTrue(summary['document_only'])
            self.assertEqual(len(model['nodes']),1)
            self.assertEqual(model['coverage']['status'],'partial')
    def test_export_binding_resolves_defaults_without_inventing_object_methods(self):
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {'a.ts':'import boot, {box} from "./b";\nboot();\nbox.run();\n', 'b.ts':'export default function start() {}\nexport const box = {};\nfunction run() {}\n'})
            model,_=generate_model(repo)
            calls=[e for e in model['edges'] if e['type']=='calls']
            self.assertEqual(len(calls),1)
            self.assertEqual(calls[0]['evidence']['locations'][0]['target_symbol'],'start')
            self.assertTrue(any(g['reason']=='object-member-call-not-resolved' for g in model['coverage']['unresolved_references']))
    def test_go_rust_and_csharp_declare_resolution_limits(self):
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {'go.mod':'module example.com/demo\n', 'main.go':'package main\nimport "example.com/demo/store"\nfunc main() {}\n','store/store.go':'package store\nfunc Save() {}\n', 'src/lib.rs':'mod store;\nuse crate::store::save;\n', 'src/store.rs':'pub fn save() {}\n', 'App.cs':'using Demo.Core;\nclass App {}\n'})
            model,_=generate_model(repo)
            self.assertIn(('main.go','store/store.go'),links(model))
            self.assertIn(('src/lib.rs','src/store.rs'),links(model))
            self.assertTrue(any('csharp-namespace' in g['reason'] for g in model['coverage']['unresolved_references']))
            self.assertEqual(model['coverage']['status'],'partial')
    def test_renames_and_missing_tracked_source_remain_visible(self):
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {'a.py':'def run(): pass\n', 'other.py':'def other(): pass\n'})
            tool.build_and_publish(repo,publish=True)
            (repo/'a.py').rename(repo/'renamed.py')
            report=tool.status_report(repo)
            self.assertIn('a.py',report['stale_modules'])
            self.assertIn('renamed.py',report['new_modules'])
            model,_=generate_model(repo)
            self.assertTrue(any(f['path']=='a.py' and f['status']=='missing' for f in model['coverage']['file_statuses']))
            run(['git','add','-A'],repo)
            self.assertIn({'from':'a.py','to':'renamed.py'},tool.status_report(repo)['renamed_modules'])
    def test_render_escapes_embedded_script_and_works_outside_codemap(self):
        data={'nodes':[], 'edges':[], 'flows':[], 'label':'</script><script>alert(1)</script>'}
        rendered=tool.render_html(data,'Example <repo>')
        self.assertIn('Example &lt;repo&gt;',rendered)
        self.assertNotIn('</script><script>alert(1)',rendered)
        with tempfile.TemporaryDirectory() as raw:
            path=Path(raw)/'preview.html'; path.write_text(rendered,encoding='utf-8'); self.assertTrue(path.is_file())
if __name__=='__main__': unittest.main()
