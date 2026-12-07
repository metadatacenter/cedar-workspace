// @ts-check
/**
 * ESLint flat config for Workspace's component templates and its specs.
 *
 * Templates are linted in full: the `.html` files and the templates written inline in
 * components, which the processor below extracts. The accessibility rules catch what a
 * template can state wrongly on its own: a label tied to nothing, a click with no key, a
 * handler on something focus cannot reach. A deliberate exception is disabled on its line with
 * the reason beside it.
 *
 * Application TypeScript is parsed only to find those inline templates. Specs and their helpers
 * are also checked against the compiler's types. Angular and Vitest hand a spec values typed
 * `any`, such as a fixture's `nativeElement` and the arguments an untyped mock records, and the
 * compiler checks nothing read from them. The rules for specs refuse every use of an `any`
 * value, so a spec reads such a value through a guard from `src/testing/`.
 *
 * `.mjs` rather than `.js` because package.json declares no `type`, so a bare `.js` would be
 * parsed as CommonJS and these imports would fail.
 */
import tseslint from "typescript-eslint";
import angular from "angular-eslint";

export default tseslint.config(
  {
    ignores: [".angular/**", ".workspace-build/**", "app/**", "browser/**", "node_modules/**"],
  },
  {
    files: ["src/**/*.ts"],
    languageOptions: { parser: tseslint.parser },
    processor: angular.processInlineTemplates,
  },
  {
    files: ["src/**/*.spec.ts", "src/testing/**/*.ts", "src/app/testing/**/*.ts"],
    languageOptions: {
      parserOptions: { project: "./tsconfig.spec.json", tsconfigRootDir: import.meta.dirname },
    },
    plugins: { "@typescript-eslint": tseslint.plugin },
    rules: {
      "@typescript-eslint/no-unsafe-argument": "error",
      "@typescript-eslint/no-unsafe-assignment": "error",
      "@typescript-eslint/no-unsafe-call": "error",
      "@typescript-eslint/no-unsafe-member-access": "error",
      "@typescript-eslint/no-unsafe-return": "error",
    },
  },
  {
    files: ["src/**/*.html"],
    extends: [...angular.configs.templateRecommended, ...angular.configs.templateAccessibility],
  },
);
