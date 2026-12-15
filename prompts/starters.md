# Starter prompts

Use `$maintain-code-map` before changing a shared module or to pick tests for a diff.

```text
Before changing the auth module, list what depends on it and which tests reference it.
```

```text
Which tests reference the files I changed? Do not run them yet.
```

```text
Can I move this helper? Show its callers two levels deep, including re-exports.
```

```text
impact shows no callers for this file. Check dynamic imports and configuration before I delete it.
```
