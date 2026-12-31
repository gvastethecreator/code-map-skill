# Contributing

Code Map is a portable Agent Skills package. Keep changes agent-agnostic unless a host-specific file is explicitly additive.

## Before opening a pull request

1. Install `SKILLS/code-map/requirements.txt` with the test interpreter, then run `python scripts/validate_package.py`.
2. Run `python -B -m unittest SKILLS/code-map/scripts/test_codemap_tool.py`.
3. Update the nearest behavioral case in `evals/cases.json` when the process contract changes.
4. Keep public documentation in American English.
5. Do not bake machine-local drive letters, user paths, or private checkout names into the skill.

A resolver change needs a test that shows the relationship it now finds or the reference it still reports as unresolved. Do not weaken an assertion to make a behavior change pass. Explain any platform-specific limitation in the pull request.

A new picture needs a project it reads from evidence, a question it answers with real names and numbers, and a test for the relation it draws. Check it on a repository of about 20 files and on one of about 2,000.
