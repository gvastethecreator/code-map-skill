#!/usr/bin/env python3
"""Observable source analysis, graph queries, and publication regressions."""
from __future__ import annotations
import copy
import json
import os
from pathlib import Path
import re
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
def call_symbols(model): return {(e['to'], l['target_symbol']) for e in model['edges'] if e['type']=='calls' for l in e['evidence']['locations']}
def links(model, kind='imports'): return {(e['from'], e['to']) for e in model['edges'] if e['type']==kind}
class CodemapToolTests(unittest.TestCase):
    def test_stage_review_publish_and_required_artifact_integrity(self):
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {'src/app.py':'def main():\n    return 1\n', 'src/notes.txt':'not source',
                                      'stash/external.js':'export const outside = 1',
                                      'docs/codemap/config.json':'{"scope":["src"]}'})
            original=(repo/'src/app.py').read_bytes()
            temporary=repo/'docs/codemap/probe.json.tmp'; temporary.hardlink_to(repo/'src/app.py')
            with self.assertRaises(FileExistsError): publication.write_atomic(repo/'docs/codemap/probe.json',b'changed')
            self.assertEqual((repo/'src/app.py').read_bytes(),original)
            self.assertTrue(temporary.exists())
            result=tool.build_and_publish(repo)
            target=repo/'docs/codemap'; staging=target/'.staging'
            self.assertEqual(result['published'], [])
            self.assertFalse((target/'codemap.json').exists())
            self.assertEqual(len(result['review']),5)
            self.assertTrue(validate_directory(repo,staging)['html'])
            self.assertIn('## Modules',(staging/'codemap.md').read_text())
            model=json.loads((staging/'codemap.json').read_text())
            full_changes=json.loads((target/'.review/architecture.json').read_text())
            self.assertEqual(model['coverage']['discovered_files'],2)
            self.assertEqual(model['coverage']['excluded'],[{'path':'src/notes.txt','reason':'not-source'}])
            self.assertEqual(model['nodes'],full_changes['added_nodes'])
            self.assertEqual([item['id'] for item in model['changes']['added_nodes']],
                             [item['id'] for item in full_changes['added_nodes']])
            self.assertNotIn('evidence',model['changes']['added_nodes'][0])
            self.assertIn('evidence',full_changes['added_nodes'][0])
            tool.publish_staging(repo,staging,target)
            self.assertFalse(tool.status_report(repo)['stale'])
            bypass=subprocess.run([sys.executable,'-B',str(SCRIPTS/'codemap_tool.py'),'render','--repo',str(repo),'--json','docs/codemap/codemap.json','--output','docs/codemap/codemap.html'],capture_output=True,text=True)
            self.assertNotEqual(bypass.returncode,0)
            self.assertIn('staging',bypass.stdout)
            bypass=subprocess.run([sys.executable,'-B',str(SCRIPTS/'codemap_tool.py'),'diff','--repo',str(repo),'--before','docs/codemap/codemap.json','--after','docs/codemap/codemap.json','--output','docs/codemap/codemap.json'],capture_output=True,text=True)
            self.assertNotEqual(bypass.returncode,0)
            self.assertIn('diff output',bypass.stdout)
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
            folder=target/'.publication'; folder.mkdir()
            for journal in [
                {'protocol':1,'phase':'unknown','existed':{name:False for name in publication.ARTIFACTS}},
                {'protocol':1,'phase':'prepared','existed':{name:None for name in publication.ARTIFACTS}},
            ]:
                saved=json.dumps(journal); (folder/'journal.json').write_text(saved)
                with self.assertRaisesRegex(CodemapError,'invalid publication journal'): publication.recover(target)
                self.assertEqual(previous,{name:(target/name).read_bytes() for name in publication.ARTIFACTS})
                self.assertEqual((folder/'journal.json').read_text(),saved)
    def test_transitive_impact_test_evidence_and_real_call_flow(self):
        with tempfile.TemporaryDirectory() as raw, tempfile.TemporaryDirectory() as cache:
            repo=init_repo(Path(raw), {'main.py':'from service import run\nif __name__ == "__main__":\n    run()\n', 'service.py':'from store import save\ndef run():\n    save()\n', 'store.py':'def save(): pass\n','tests/test_service.py':'from service import run\ndef test_run(): run()\n'})
            args=tool.build_parser().parse_args(['impact','--repo',str(repo),'--module','store.py','--module','service.py'])
            with patch.object(generator,'cache_directory',return_value=Path(cache)):
                cold=tool.command_impact(args)
                with patch.object(generator,'parse_file',side_effect=AssertionError('cache miss')):
                    self.assertEqual(tool.command_impact(args),cold)
                source=(repo/'main.py').read_text()
                (repo/'main.py').write_text('')
                self.assertNotIn('main.py',[p['module'] for p in tool.command_impact(args)['paths']])
                (repo/'main.py').write_text(source)
            self.assertIn('main.py',[p['module'] for p in cold['paths']])
            self.assertEqual(run(['git','status','--porcelain'],repo),'')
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
            self.assertIn(('App.cs','external:csharp:Demo'),links(model))
    def test_csharp_types_resolve_through_namespaces_fields_locals_and_statics(self):
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {
                'App/App.cs':'using Demo.Core;\nusing System;\nnamespace Demo.App;\npublic class App {\n  private readonly Store _store;\n  public App(Store store) { _store = store; }\n  public void Run(Logger log) {\n    _store.Save();\n    var cache = new Cache();\n    cache.Put();\n    Store.Create();\n    log.Write();\n    Helper();\n    Console.WriteLine();\n    _store.Missing();\n  }\n  void Helper() {}\n}\n',
                'Core/Store.cs':'namespace Demo.Core {\n  public class Store { public void Save() {} public static Store Create() => new Store(); }\n}\n',
                'Core/Cache.cs':'namespace Demo.Core;\npublic record Cache { public void Put() {} }\n',
                'Other/Logger.cs':'namespace Demo.Other;\npublic class Logger { public void Write() {} }\n'})
            model,_=generate_model(repo)
            calls=call_symbols(model)
            self.assertEqual(calls,{('Core/Store.cs','Store.Save'),('Core/Store.cs','Store.Create'),('Core/Cache.cs','Cache.Put')})
            self.assertIn(('App/App.cs','Core/Store.cs'),links(model))
            self.assertNotIn(('App/App.cs','Other/Logger.cs'),links(model))
            reasons={(g['path'],g['reason']) for g in model['coverage']['unresolved_references']}
            self.assertIn(('App/App.cs','call-target-symbol-not-resolved'),reasons)
            self.assertIn(('App/App.cs','external:csharp:System'),links(model))
    def test_rust_calls_resolve_through_use_and_mod_paths(self):
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {'src/main.rs':'mod store;\nmod net;\nuse crate::store::{save as persist};\nuse net::get;\nfn main() {\n    persist();\n    store::load();\n    crate::net::get();\n    get();\n    helper();\n    String::new();\n    store::missing();\n}\nfn helper() {}\n', 'src/store.rs':'pub fn save() {}\npub fn load() {}\n', 'src/net.rs':'pub fn get() {}\n'})
            model,_=generate_model(repo)
            calls=call_symbols(model)
            self.assertEqual(calls,{('src/store.rs','save'),('src/store.rs','load'),('src/net.rs','get')})
            self.assertTrue(any(t['kind']=='main-function' and t['path']=='src/main.rs' for t in model['triggers']))
            self.assertTrue(any(g['reason']=='call-target-symbol-not-resolved' for g in model['coverage']['unresolved_references']))
    def test_rust_nested_modules_super_and_crate_root_items(self):
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {'Cargo.toml':'[package]\nname="demo"\n', 'src/main.rs':'mod app;\npub struct AppState;\nfn main() { app::apply(); }\n', 'src/app.rs':'mod dock;\nmod run;\npub use dock::apply;\n', 'src/app/dock.rs':'pub fn apply() {}\n', 'src/app/run.rs':'use super::dock::apply;\nuse crate::AppState;\nuse self::inner::x;\nfn go() { apply(); }\n', 'src/app/run/inner.rs':'pub fn x() {}\n'})
            model,_=generate_model(repo)
            for edge in [('src/main.rs','src/app.rs'),('src/app.rs','src/app/dock.rs'),('src/app.rs','src/app/run.rs'),('src/app/run.rs','src/app/dock.rs'),('src/app/run.rs','src/main.rs'),('src/app/run.rs','src/app/run/inner.rs')]:
                self.assertIn(edge,links(model))
            self.assertEqual(links(model,'calls'),{('src/app/run.rs','src/app/dock.rs'),('src/main.rs','src/app/dock.rs')})
            self.assertFalse(any(g['reason']=='unresolved-local-import' for g in model['coverage']['unresolved_references']))
    def test_go_receivers_locals_and_same_package_files(self):
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {'go.mod':'module example.com/demo\n', 'store/store.go':'package store\ntype Store struct{}\nfunc (s *Store) Save() { s.flush(); v := &Store{}; v.flush(); var w Store; w.flush(); helper(); len("x") }\n', 'store/flush.go':'package store\nfunc (s *Store) flush() {}\nfunc helper() {}\n'})
            model,_=generate_model(repo)
            self.assertEqual(links(model,'calls'),{('store/store.go','store/flush.go')})
            self.assertEqual([e['evidence_count'] for e in model['edges'] if e['type']=='calls'],[4])
            self.assertLessEqual(call_symbols(model),{('store/flush.go','Store.flush'),('store/flush.go','helper')})
    def test_namespace_reexports_resolve_member_calls(self):
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {'app.ts':'import {db} from "./lib";\nimport hljs from "highlight.js";\ndb.save();\nhljs.highlight("code");\n', 'lib/index.ts':'export * as db from "./db";\n', 'lib/db.ts':'export function save() {}\n'})
            model,_=generate_model(repo)
            calls=call_symbols(model)
            self.assertEqual(calls,{('lib/db.ts','save')})
            self.assertIn(('app.ts','external:javascript:highlight.js'),links(model))
    def test_reexport_barrels_resolve_calls_to_the_defining_file(self):
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {'app.ts':'import {save, load, drop} from "./lib";\nsave();\nload();\ndrop();\n', 'lib/index.ts':'export {write as save} from "./write";\nexport * from "./read";\nimport {remove} from "./remove";\nexport {remove as drop};\n', 'lib/write.ts':'export function write() {}\n', 'lib/read.ts':'export function load() {}\n', 'lib/remove.ts':'export function remove() {}\n'})
            model,_=generate_model(repo)
            calls=call_symbols(model)
            self.assertEqual(calls,{('lib/write.ts','write'),('lib/read.ts','load'),('lib/remove.ts','remove')})
            self.assertIn(('app.ts','lib/index.ts'),links(model))
    def test_go_package_calls_main_trigger_and_rust_grouped_imports(self):
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {'go.mod':'module example.com/demo\n', 'main.go':'package main\nimport (\n\t"fmt"\n\tdb "example.com/demo/store"\n)\nfunc main() {\n\tdb.Save()\n\tfmt.Println()\n}\nfunc other(db int) {\n\tdb.Save()\n}\n', 'store/store.go':'package store\nfunc Save() {}\n', 'store/load.go':'package store\nfunc Load() {}\n', 'store/store_test.go':'package store\n', 'src/lib.rs':'mod net;\nmod store;\nuse crate::{net::*, store::{self, save as persist}};\nmod tests {}\n', 'src/net.rs':'pub fn get() {}\n', 'src/store.rs':'pub fn save() {}\n'})
            model,_=generate_model(repo)
            self.assertIn(('main.go','store/store.go'),links(model,'calls'))
            self.assertNotIn(('main.go','store/load.go'),links(model,'calls'))
            self.assertNotIn(('main.go','store/store_test.go'),links(model))
            self.assertTrue(any(g['reason']=='shadowed-call-binding' and g['path']=='main.go' for g in model['coverage']['unresolved_references']))
            self.assertTrue(any(t['kind']=='main-function' for t in model['triggers']))
            self.assertIn(('src/lib.rs','src/net.rs'),links(model))
            self.assertIn(('src/lib.rs','src/store.rs'),links(model))
            reasons={g['reason'] for g in model['coverage']['unresolved_references']}
            self.assertNotIn('rust-grouped-import-not-resolved',reasons)
            self.assertFalse(any(g['reason']=='unresolved-local-import' and g['path']=='src/lib.rs' for g in model['coverage']['unresolved_references']))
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
        data={'nodes':[], 'edges':[], 'flows':[], 'label':'</script><script>alert(1)</script> __REPO_NAME__ __CODEMAP_DATA__'}
        rendered=tool.render_html(data,'Example <repo> __CODEMAP_DATA__ __REPO_NAME__')
        self.assertIn('Example &lt;repo&gt; __CODEMAP_DATA__ __REPO_NAME__',rendered)
        self.assertNotIn('</script><script>alert(1)',rendered)
        embedded=re.search(r'<script id="codemap-data" type="application/json">([\s\S]*?)</script>',rendered)
        self.assertEqual(json.loads(embedded.group(1)),data)
        with tempfile.TemporaryDirectory() as raw:
            path=Path(raw)/'preview.html'; path.write_text(rendered,encoding='utf-8'); self.assertTrue(path.is_file())
if __name__=='__main__': unittest.main()
