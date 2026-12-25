import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
	{ ignores: ["build/", ".claude/"] },
	js.configs.recommended,
	{
		files: ["**/*.ts"],
		extends: [tseslint.configs.recommendedTypeChecked],
		languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
	},
	{
		files: ["**/*.test.ts", "src/lib/test-support/**"],
		rules: { "@typescript-eslint/unbound-method": "off" },
	},
	{
		files: ["test/**/*.js"],
		languageOptions: {
			sourceType: "commonjs",
			globals: { require: "readonly", __dirname: "readonly", before: "readonly", after: "readonly", describe: "readonly", it: "readonly", Buffer: "readonly", URL: "readonly", fetch: "readonly", process: "readonly", AbortController: "readonly", setTimeout: "readonly", setImmediate: "readonly" },
		},
	},
);
