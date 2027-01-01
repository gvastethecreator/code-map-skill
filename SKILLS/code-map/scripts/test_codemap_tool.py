#!/usr/bin/env python3
"""Observable source analysis and impact query regressions."""
from __future__ import annotations
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
SCRIPTS = Path(__file__).resolve().parent
sys.path.insert(0, str(SCRIPTS))
import codemap_live as live
import codemap_tool as tool
from codemap_inventory import policy
from codemap_model import impact
from codemap_project import describe
from codemap_trace import trace
from codemap_view import page
GIT_ENV = {f'GIT_{role}_{field}': value for role in ('AUTHOR','COMMITTER') for field,value in [('NAME','codemap-test'),('EMAIL','codemap-test@example.com')]}
def run(command, cwd):
    result = subprocess.run(command, cwd=cwd, capture_output=True, text=True, encoding='utf-8', env={**os.environ, **GIT_ENV})
    if result.returncode: raise AssertionError(result.stderr or result.stdout)
    return result.stdout
def init_repo(root, files):
    root = root.resolve()  # Windows runners hand out 8.3 temp paths
    for relative, content in files.items():
        path = root / relative; path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding='utf-8')
    run(['git','init'], root); run(['git','add','-A'], root); run(['git','-c','commit.gpgsign=false','commit','-m','seed'], root)
    return root
_CACHE = tempfile.TemporaryDirectory()
_PATCH = patch.object(live, 'cache_directory', return_value=Path(_CACHE.name))
def setUpModule(): _PATCH.start()
def tearDownModule(): _PATCH.stop(); _CACHE.cleanup()
def generate_model(repo, **options): return live.live_model(repo, policy(repo, **options))
def call_symbols(model): return {(e['to'], l['target_symbol']) for e in model['edges'] if e['type']=='calls' for l in e['evidence']['locations']}
def links(model, kind='imports'): return {(e['from'], e['to']) for e in model['edges'] if e['type']==kind}
class CodemapToolTests(unittest.TestCase):
    def test_request_is_followed_both_ways_through_a_handed_in_function(self):
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {
                'ui/Panel.tsx':'import {retryJob} from "./api";\nexport function Panel() { return <button onClick={() => retryJob("1")} />; }\n',
                'ui/api.ts':'export function retryJob(id: string) { return fetch(`/api/jobs/${id}/retry`, {method: "POST"}); }\n',
                'server/routes.ts':'import {Hono} from "hono";\nexport function jobRoutes({requeueJob}: any) {\n  const app = new Hono();\n  app.post("/api/jobs/:id/retry", (c) => {\n    return c.json(requeueJob(c.req.param("id")));\n  });\n  return app;\n}\n',
                'server/app.ts':'import * as store from "./db";\nimport {jobRoutes} from "./routes";\nexport const app = jobRoutes({requeueJob: (id: string) => store.requeueJob(id)});\n',
                'server/db.ts':'const schema = `CREATE TABLE jobs (id TEXT)`;\nexport function requeueJob(id: string) { return db.run(`UPDATE jobs SET id = ?`, id); }\n'})
            found=describe(live.live_analysis(repo, policy(repo)))
            down, up = trace(found,'POST /api/jobs/:id/retry'), trace(found,'jobs')
            for place in ('ui/Panel.tsx','server/db.ts:2 requeueJob','writes jobs'): self.assertIn(place, down)
            self.assertIn('Requests that can write it: 1', up); self.assertIn('ui/Panel.tsx', up)
            kind, html = page(found, None)
            self.assertEqual(kind,'requests'); self.assertNotIn('{{', html.split('<script id="data"')[0])
    def test_lights_and_knots_count_only_what_loads(self):
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {
                'src/a.ts':'import {b} from "./b";\nexport const a = () => b;\n','src/b.ts':'import {c} from "./c";\nexport const b = () => c;\n','src/c.ts':'\nimport {a} from "./a";\nexport const c = () => a;\n',
                'src/late.ts':'import {open} from "./shell";\nexport const late = () => open;\n','src/shell.ts':'export const open = () => import("./late");\n',
                'src/shape.ts':'export type Shape = 1;\n','src/alone.ts':'export const alone = 1;\n',
                'test/help.ts':'import {b} from "../src/b";\nexport const help = b;\n','test/a.test.ts':'import {help} from "./help";\nimport type {Shape} from "../src/shape";\nhelp();\n',
                'crate/Cargo.toml':'[package]\nname = "crate"\n','crate/src/lib.rs':'mod part;\nmod tests;\n','crate/src/part.rs':'use crate::Thing;\n#[test]\nfn works() {}\n','crate/src/tests.rs':'use super::*;\n'})
            found=describe(live.live_analysis(repo, policy(repo)))
            light=found['lamps']
            self.assertEqual(light['tests']['test/a.test.ts'], ['src/b.ts']); self.assertNotIn('test/help.ts', light['tests']); self.assertEqual(light['own'], {'crate/src/part.rs'})
            self.assertLessEqual({'src/a.ts','src/b.ts','src/c.ts','crate/src/part.rs'}, light['lit']); self.assertFalse({'src/alone.ts','src/shape.ts'} & light['lit'])
            # A lazy import and a Rust module declaration tie nothing.
            self.assertEqual([knot['files'] for knot in found['knots']], [['src/a.ts','src/b.ts','src/c.ts']])
            knot=found['knots'][0]
            self.assertEqual((len(knot['cuts']), knot['left'], sorted(knot['level'].values())), (1, 0, [0, 1, 2]))
            self.assertIn('"kind":"knots"', page(found, 'knots')[1])
    def test_history_gives_pairs_and_layers(self):
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {**{f'src/p{i}.ts':f'export const p{i} = 0;\n' for i in range(3)}, **{f'src/q{i}.ts':f'export const q{i} = 0;\n' for i in range(3)}, 'src/still.ts':'export const still = 0;\n'})
            for turn in range(1, 7):
                for name in ('p', 'q'):
                    for i in range(3 if turn < 6 else 1): (repo/f'src/{name}{i}.ts').write_text(f'export const {name}{i} = {turn};\n', encoding='utf-8')
                subprocess.run(['git','-c','commit.gpgsign=false','commit','-qam',f'turn {turn}'], cwd=repo, check=True, env={**os.environ, **GIT_ENV, 'GIT_AUTHOR_DATE':f'{1700000000 + turn * 86400} +0000'})
            found=describe(live.live_analysis(repo, policy(repo)))
            touches=found['history']['touches']
            self.assertEqual((len(touches['src/still.ts']), len(touches['src/p0.ts']), len(touches['src/p1.ts'])), (1, 7, 6))
            kind, html = page(found, 'strings')
            self.assertEqual(kind, 'strings'); self.assertNotIn('{{', html.split('<script id="data"')[0])
    def test_frame_lists_calls_in_order_for_each_screen(self):
        systems=['input','physics','camera','sound','world','hud']
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {'index.html':'<script type="module" src="/main.ts"></script>',
                **{f'{name}.ts':f'export function step{name.title()}() {{}}\n' for name in systems},
                'main.ts':''.join(f'import {{step{name.title()}}} from "./{name}";\n' for name in systems)+'type Screen = "menu" | "race" | "results";\nlet screen: Screen = "menu";\nfunction go(next: Screen) { screen = next; }\nfunction tick() {\n  stepInput();\n  if (screen === "race") { stepPhysics(); stepCamera(); }\n  if (screen === "menu" || screen === "results") stepSound();\n  stepWorld(); stepHud();\n  requestAnimationFrame(tick);\n}\nrequestAnimationFrame(tick);\n'})
            game=describe(live.live_analysis(repo, policy(repo)))['game']
            order=lambda name: [step['file'][:-3] for step in game['steps'] if name in step['screens']]
            self.assertEqual(order('race'),['input','physics','camera','world','hud'])
            self.assertEqual(order('menu'),['input','sound','world','hud'])
    def test_rust_messages_go_from_the_sender_to_the_thread_that_matches_them(self):
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {'Cargo.toml':'[package]\nname = "app"\n',
                'src/main.rs':'mod desk;\nfn main() { let d = desk::Desk::new(); d.save(); }\n',
                'src/store.rs':'pub fn write() {}\n',
                'src/desk.rs':'use std::sync::mpsc::{channel, Receiver, Sender};\nuse std::thread;\nuse crate::store;\nenum Ask { Save, Close }\nenum Answer { Saved }\npub struct Desk { asks: Sender<Ask>, answers: Receiver<Answer> }\nimpl Desk {\n    pub fn new() -> Self {\n        let (asks, waiting) = channel();\n        let (done, answers) = channel();\n        thread::spawn(move || work(&waiting, &done));\n        thread::spawn(|| store::write());\n        Self { asks, answers }\n    }\n    pub fn save(&self) { let _ = self.asks.send(Ask::Save); }\n    pub fn take(&self) { while let Ok(answer) = self.answers.try_recv() { match answer { Answer::Saved => {} } } }\n}\nfn work(waiting: &Receiver<Ask>, done: &Sender<Answer>) {\n    while let Ok(ask) = waiting.recv() {\n        match ask { Ask::Save => { store::write(); let _ = done.send(Answer::Saved); } Ask::Close => return }\n    }\n}\n#[cfg(test)]\nmod tests { fn t() { std::thread::spawn(|| {}); } }\n'})
            found=describe(live.live_analysis(repo, policy(repo)))
            talks={talk['label']:(talk['from'], talk['to']) for talk in found['threads']['talks']}
            lanes=found['threads']['lanes']
            self.assertEqual(len(lanes), 2)
            self.assertEqual(talks, {'Ask::Save':(-1,0), 'Answer::Saved':(0,-1)})
            self.assertIn(('src/store.rs','write'), lanes[0]['runs']); self.assertTrue(lanes[0]['waits']); self.assertFalse(lanes[1]['waits'])
            self.assertEqual(page(found, None)[0], 'threads')
    def test_packages_are_ordered_by_what_they_need(self):
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {'package.json':'{"name":"@x/root","private":true,"workspaces":["packages/*"]}',
                **{f'packages/{name}/package.json':f'{{"name":"@x/{name}","exports":"./src/index.ts","dependencies":{{"@x/{needs}":"*"}}}}' for name, needs in (('core','none'),('kit','core'),('app','none'))},
                'packages/core/src/index.ts':'export const one = 1;\n',
                'packages/kit/src/index.ts':'import {one} from "@x/core";\nexport const two = one + 1;\n',
                'packages/app/src/index.ts':'import {two} from "@x/kit";\nexport const three = two + 1;\n'})
            found=describe(live.live_analysis(repo, policy(repo)))
            self.assertEqual({m['name']:m['layer'] for m in found['packages']['members']}, {'core':0,'kit':1,'app':2})
            self.assertEqual(found['packages']['hidden'], {('packages/app','packages/kit')})
            self.assertEqual(page(found, None)[0], 'packages')
    def test_public_names_reach_the_file_that_defines_them_behind_a_built_entry(self):
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {'package.json':'{"name":"kit","exports":{".":{"import":"./dist/index.mjs"},"./shapes/*":"./src/shapes/*.ts"}}',
                'src/index.ts':'export {draw as paint, place, type Pen} from "./draw";\nexport {Panel, usePanel} from "./panel";\nexport * from "./color";\nexport const VERSION = 1;\n',
                'src/draw.ts':'import {mix} from "./color";\nimport three from "three";\nexport function draw() { return mix(three); }\nexport interface Pen { size: number }\nexport const place = (at: {\n  x: number;\n  y: number;\n}): number => at.x;\n',
                'src/color.ts':'export const mix = (a: any) => a;\nexport const hue = 1;\n',
                'src/panel.tsx':'export const Panel = memo(function Panel() { return <b />; });\nexport const usePanel = (size = 2): number => size;\n',
                'src/shapes/box.ts':'export const box = 1;\n'})
            found=describe(live.live_analysis(repo, policy(repo)))
            names={item['name']:(item['file'], item['doors']) for item in found['surface']['names']}
            self.assertEqual(names['paint'], ('src/draw.ts',['.'])); self.assertEqual(names['hue'], ('src/color.ts',['.'])); self.assertEqual(names['box'], ('src/shapes/box.ts',['./shapes/box']))
            self.assertEqual({item['name']:item['kind'] for item in found['surface']['names']}, {'paint':'function','place':'function','Pen':'type','Panel':'component','usePanel':'hook','mix':'function','hue':'value','VERSION':'value','box':'value'})
            self.assertEqual(found['surface']['outside']['src/draw.ts'], {'three'})
            self.assertEqual(page(found, None)[0], 'surface')
    def test_skill_pack_separates_what_is_read_run_and_never_named(self):
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {
                'skills/paint/SKILL.md':'---\nname: paint\ndescription: Paint things.\n---\n\nRead [colors](references/colors.md) and run `scripts/mix.py`. Then use `frame-it`.\n',
                'skills/paint/references/colors.md':'See `deep.md`.\n', 'skills/paint/references/deep.md':'Deep.\n', 'skills/paint/references/old.md':'Nobody names this.\n',
                'skills/paint/scripts/mix.py':'print(1)\n',
                'skills/frame-it/SKILL.md':'---\nname: frame-it\ndescription: Frame.\n---\n\nFrame.\n'})
            found=describe(live.live_analysis(repo, policy(repo)))
            paint=next(item for item in found['skills']['skills'] if item['name']=='paint'); home='skills/paint/'
            self.assertEqual(paint['read'], [home+'references/colors.md', home+'references/deep.md']); self.assertEqual(paint['run'], [home+'scripts/mix.py']); self.assertEqual(paint['lost'], [home+'references/old.md'])
            self.assertEqual(found['skills']['mentions'][home+'SKILL.md']['skills/frame-it/SKILL.md'], 6)
            self.assertEqual(page(found, None)[0], 'skills')
    def test_crates_of_one_workspace_import_each_other(self):
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {'crates/core/Cargo.toml':'[package]\nname = "my-core"\n','crates/core/src/lib.rs':'pub mod engine;\n','crates/core/src/engine.rs':'pub fn run() {}\n',
                'crates/app/Cargo.toml':'[package]\nname = "app"\n','crates/app/src/main.rs':'use my_core::engine::run;\nfn main() { run(); }\n'})
            self.assertIn(('crates/app/src/main.rs','crates/core/src/engine.rs'), links(generate_model(repo)))
    def test_comments_strings_shadowing_and_types_do_not_create_runtime_calls(self):
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {
                'a.ts':'// import { fake } from "./missing";\nconst text = "require(\'./missing\')";\nimport type {Thing} from "./b";\nimport {run} from "./b";\nfunction shadow(run: any) { run(); }\nfunction live() { run(); }\n',
                'b.ts':'export interface Thing {}\nexport function run() {}\n'})
            model=generate_model(repo)
            self.assertEqual(links(model),{('a.ts','b.ts')})
            calls=[e for e in model['edges'] if e['type']=='calls']
            self.assertEqual(len(calls),1)
            self.assertEqual(calls[0]['evidence']['locations'][0]['start_line'],6)
            self.assertEqual(calls[0]['evidence_count'],1)
            self.assertTrue(any(e.get('type_only') for e in model['edges']))
    def test_alias_resolution_and_missing_local_reference_are_explicit(self):
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {'tsconfig.json':'{"extends":"./tsconfig.base.json"}', 'tsconfig.base.json':'{"compilerOptions":{"baseUrl":".","paths":{"@/*":["src/*"], /* alias */},}}', 'src/a.ts':'import {run} from "@/b";\nimport "./missing";\nrun();', 'src/b.ts':'export function run() {}'})
            model=generate_model(repo,scopes=['src'])
            self.assertIn(('src/a.ts','src/b.ts'),links(model))
            self.assertIn(('src/a.ts','src/b.ts'),links(model,'calls'))
            self.assertEqual(model['coverage']['status'],'partial')
            self.assertTrue(any(g['reference']=='./missing' for g in model['coverage']['unresolved_references']))
    def test_inventory_policy_scope_exclusion_and_old_maps(self):
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {'a.py':'def run(): pass\n', 'lib/x.py':'def x(): pass\n', 'docs/codemap/old.ts':'export const old = 1;\n'})
            (repo/'b.py').write_text('import a\n'); (repo/'c.py').write_text('import b\n')
            model=generate_model(repo)
            self.assertEqual({n['id'] for n in model['nodes']},{'a.py','b.py','c.py','lib/x.py'})
            model=generate_model(repo,inventory='tracked')
            self.assertEqual(model['coverage']['omitted_untracked'],['b.py','c.py'])
            self.assertNotIn('c.py',{n['id'] for n in model['nodes']})
            self.assertEqual({n['id'] for n in generate_model(repo,scopes=['lib'])['nodes']},{'lib/x.py'})
            self.assertNotIn('lib/x.py',{n['id'] for n in generate_model(repo,exclusions=['lib'])['nodes']})
            self.assertEqual(run(['git','diff','--cached','--name-only'],repo),'')
    def test_transitive_impact_test_evidence_and_real_call_flow(self):
        with tempfile.TemporaryDirectory() as raw, tempfile.TemporaryDirectory() as cache:
            repo=init_repo(Path(raw), {'main.py':'from service import run\nif __name__ == "__main__":\n    run()\n', 'service.py':'from store import save\ndef run():\n    save()\n', 'store.py':'def save(): pass\n','tests/test_service.py':'from service import run\ndef test_run(): run()\n'})
            args=tool.build_parser().parse_args(['impact','--repo',str(repo),'--module','store.py','--module','service.py'])
            with patch.object(live,'cache_directory',return_value=Path(cache)):
                cold=tool.command_impact(args)
                with patch.object(live,'parse_file',side_effect=AssertionError('cache miss')):
                    self.assertEqual(tool.command_impact(args),cold)
                source=(repo/'main.py').read_text()
                (repo/'main.py').write_text('')
                self.assertNotIn('main.py',[p['module'] for p in tool.command_impact(args)['paths']])
                (repo/'main.py').write_text(source)
            self.assertIn('main.py',[p['module'] for p in cold['paths']])
            self.assertEqual(run(['git','status','--porcelain'],repo),'')
            model=generate_model(repo)
            result=impact(model,['store.py'],depth=3)
            self.assertTrue(any(p['path']==['store.py','service.py','main.py'] for p in result['paths']))
            self.assertIn('tests/test_service.py',[t['path'] for t in result['tests']])
            self.assertTrue(any(f['steps']==['main.py','service.py','store.py'] for f in model['flows']))
    def test_limit_caps_listed_paths_but_not_related_tests(self):
        files={f'src/m{i}.ts':f'export function f{i}() {{}}\n' for i in range(3)}
        for i in range(3):
            files[f'src/u{i}.ts']=f'import {{f{i}}} from "./m{i}";\nf{i}();\n'
            files[f'tests/u{i}.test.ts']=f'import {{f{i}}} from "../src/u{i}";\n'
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw),files)
            for i in range(3): (repo/f'src/m{i}.ts').write_text(f'export function f{i}() {{}}\n// edit\n')
            args=tool.build_parser().parse_args(['impact','--repo',str(repo),'--changed','--limit','2'])
            result=tool.command_impact(args)
            self.assertTrue(result['truncated']); self.assertEqual(len(result['paths']),2)
            self.assertEqual([t['path'] for t in result['tests']],[f'tests/u{i}.test.ts' for i in range(3)])
            self.assertEqual(result['roots'],[f'src/m{i}.ts' for i in range(3)])
    def test_manifests_and_document_links_have_distinct_evidence(self):
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {'package.json':'{"main":"src/index.js"}', 'src/index.js':'export function boot() {}', 'README.md':'See src/index.js\n','skills/a/SKILL.md':'Uses beta.\n','skills/b/SKILL.md':'See [a](../a/SKILL.md).\n'})
            model=generate_model(repo)
            self.assertIn(('package.json','src/index.js'),links(model,'reads'))
            self.assertIn(('skills/b/SKILL.md','skills/a/SKILL.md'),links(model,'reads'))
            self.assertNotIn(('skills/a/SKILL.md','skills/b/SKILL.md'),links(model,'reads'))
            self.assertNotIn('README.md',{loc['path'] for e in model['edges'] for loc in e['evidence']['locations']})
    def test_unsupported_and_docs_only_inventory_are_not_claimed_complete(self):
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {'src/app.vue':'<template>Hello</template>'})
            model=generate_model(repo); self.assertEqual(model['coverage']['status'],'partial')
            self.assertEqual(model['coverage']['analyzed_files'],0)
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {'README.md':'# Notes\n'})
            model=generate_model(repo); self.assertTrue(model['coverage']['document_only'])
            self.assertEqual(len(model['nodes']),1)
            self.assertEqual(model['coverage']['status'],'partial')
    def test_export_binding_resolves_defaults_without_inventing_object_methods(self):
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {'a.ts':'import boot, {box} from "./b";\nboot();\nbox.run();\n', 'b.ts':'export default function start() {}\nexport const box = {};\nfunction run() {}\n'})
            model=generate_model(repo)
            calls=[e for e in model['edges'] if e['type']=='calls']
            self.assertEqual(len(calls),1)
            self.assertEqual(calls[0]['evidence']['locations'][0]['target_symbol'],'start')
            self.assertTrue(any(g['reason']=='object-member-call-not-resolved' for g in model['coverage']['unresolved_references']))
    def test_go_rust_and_csharp_declare_resolution_limits(self):
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {'go.mod':'module example.com/demo\n', 'main.go':'package main\nimport "example.com/demo/store"\nfunc main() {}\n','store/store.go':'package store\nfunc Save() {}\n', 'src/lib.rs':'mod store;\nuse crate::store::save;\n', 'src/store.rs':'pub fn save() {}\n', 'App.cs':'using Demo.Core;\nclass App {}\n'})
            model=generate_model(repo)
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
            model=generate_model(repo)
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
            model=generate_model(repo)
            calls=call_symbols(model)
            self.assertEqual(calls,{('src/store.rs','save'),('src/store.rs','load'),('src/net.rs','get')})
            self.assertTrue(any(t['kind']=='main-function' and t['path']=='src/main.rs' for t in model['triggers']))
            self.assertTrue(any(g['reason']=='call-target-symbol-not-resolved' for g in model['coverage']['unresolved_references']))
    def test_rust_nested_modules_super_and_crate_root_items(self):
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {'Cargo.toml':'[package]\nname="demo"\n', 'src/main.rs':'mod app;\npub struct AppState;\nfn main() { app::apply(); }\n', 'src/app.rs':'mod dock;\nmod run;\npub use dock::apply;\n', 'src/app/dock.rs':'pub fn apply() {}\n', 'src/app/run.rs':'use super::dock::apply;\nuse crate::AppState;\nuse self::inner::x;\nfn go() { apply(); }\n', 'src/app/run/inner.rs':'pub fn x() {}\n'})
            model=generate_model(repo)
            for edge in [('src/main.rs','src/app.rs'),('src/app.rs','src/app/dock.rs'),('src/app.rs','src/app/run.rs'),('src/app/run.rs','src/app/dock.rs'),('src/app/run.rs','src/main.rs'),('src/app/run.rs','src/app/run/inner.rs')]:
                self.assertIn(edge,links(model))
            self.assertEqual(links(model,'calls'),{('src/app/run.rs','src/app/dock.rs'),('src/main.rs','src/app/dock.rs')})
            self.assertFalse(any(g['reason']=='unresolved-local-import' for g in model['coverage']['unresolved_references']))
    def test_go_receivers_locals_and_same_package_files(self):
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {'go.mod':'module example.com/demo\n', 'store/store.go':'package store\ntype Store struct{}\nfunc (s *Store) Save() { s.flush(); v := &Store{}; v.flush(); var w Store; w.flush(); helper(); len("x") }\n', 'store/flush.go':'package store\nfunc (s *Store) flush() {}\nfunc helper() {}\n'})
            model=generate_model(repo)
            self.assertEqual(links(model,'calls'),{('store/store.go','store/flush.go')})
            self.assertEqual([e['evidence_count'] for e in model['edges'] if e['type']=='calls'],[4])
            self.assertLessEqual(call_symbols(model),{('store/flush.go','Store.flush'),('store/flush.go','helper')})
    def test_namespace_reexports_resolve_member_calls(self):
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {'app.ts':'import {db} from "./lib";\nimport hljs from "highlight.js";\ndb.save();\nhljs.highlight("code");\n', 'lib/index.ts':'export * as db from "./db";\n', 'lib/db.ts':'export function save() {}\n'})
            model=generate_model(repo)
            calls=call_symbols(model)
            self.assertEqual(calls,{('lib/db.ts','save')})
            self.assertIn(('app.ts','external:javascript:highlight.js'),links(model))
    def test_reexport_barrels_resolve_calls_to_the_defining_file(self):
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {'app.ts':'import {save, load, drop} from "./lib";\nsave();\nload();\ndrop();\n', 'lib/index.ts':'export {write as save} from "./write";\nexport * from "./read";\nimport {remove} from "./remove";\nexport {remove as drop};\n', 'lib/write.ts':'export function write() {}\n', 'lib/read.ts':'export function load() {}\n', 'lib/remove.ts':'export function remove() {}\n'})
            model=generate_model(repo)
            calls=call_symbols(model)
            self.assertEqual(calls,{('lib/write.ts','write'),('lib/read.ts','load'),('lib/remove.ts','remove')})
            self.assertIn(('app.ts','lib/index.ts'),links(model))
    def test_go_package_calls_main_trigger_and_rust_grouped_imports(self):
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {'go.mod':'module example.com/demo\n', 'main.go':'package main\nimport (\n\t"fmt"\n\tdb "example.com/demo/store"\n)\nfunc main() {\n\tdb.Save()\n\tfmt.Println()\n}\nfunc other(db int) {\n\tdb.Save()\n}\n', 'store/store.go':'package store\nfunc Save() {}\n', 'store/load.go':'package store\nfunc Load() {}\n', 'store/store_test.go':'package store\n', 'src/lib.rs':'mod net;\nmod store;\nuse crate::{net::*, store::{self, save as persist}};\nmod tests {}\n', 'src/net.rs':'pub fn get() {}\n', 'src/store.rs':'pub fn save() {}\n'})
            model=generate_model(repo)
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
    def test_removed_tracked_source_remains_visible(self):
        with tempfile.TemporaryDirectory() as raw:
            repo=init_repo(Path(raw), {'a.py':'def run(): pass\n', 'other.py':'def other(): pass\n'})
            (repo/'a.py').rename(repo/'renamed.py')
            model=generate_model(repo)
            self.assertTrue(any(f['path']=='a.py' and f['status']=='missing' for f in model['coverage']['file_statuses']))
            self.assertIn('renamed.py',{n['id'] for n in model['nodes']})
if __name__=='__main__': unittest.main()
