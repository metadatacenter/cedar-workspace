// @ts-check
/**
 * ESLint flat config for Workspace's component templates, application code, scripts and specs.
 *
 * Templates are linted in full: the `.html` files and the templates written inline in
 * components, which the processor below extracts. The accessibility rules catch what a
 * template can state wrongly on its own: a label tied to nothing, a click with no key, a
 * handler on something focus cannot reach. A deliberate exception is disabled on its line with
 * the reason beside it.
 *
 * Application TypeScript extracts inline templates and enforces security rules and `no-explicit-any`
 * (and `tools/` and `browser/` scripts enforce the eval/Function security rules). Specs and their helpers
 * are also checked against the compiler's types. Angular and Vitest hand a spec values typed
 * `any`, such as a fixture's `nativeElement` and the arguments an untyped mock records, and the
 * compiler checks nothing read from them. The rules for specs refuse every use of an `any`
 * value, so a spec reads such a value through a guard from `src/testing/`.
 *
 * Specs also declare no definite assignment, such as `let resolve!: () => void`. Its `!` asserts
 * that the value is set before it is read, and the compiler takes that on trust. A spec that
 * settles a promise later takes it from `deferred()` or `deferredCall()` in
 * `src/testing/deferred.ts`, and reads any other value set in a callback through `defined()`.
 *
 * `.mjs` rather than `.js` because package.json declares no `type`, so a bare `.js` would be
 * parsed as CommonJS and these imports would fail.
 */
import tseslint from "typescript-eslint";
import angular from "angular-eslint";

export default tseslint.config(
  {
    ignores: [
      ".angular/**",
      ".workspace-build/**",
      "app/**",
      "browser/node_modules/**",
      "browser/playwright-report/**",
      "browser/test-results/**",
      "node_modules/**",
    ],
  },
  {
    files: ["src/**/*.ts"],
    languageOptions: { parser: tseslint.parser },
    processor: angular.processInlineTemplates,
    plugins: { "@typescript-eslint": tseslint.plugin },
    rules: {
      "no-eval": "error",
      "no-implied-eval": "error",
      "no-new-func": "error",
      "no-script-url": "error",
      "@typescript-eslint/no-explicit-any": "error",
      "no-restricted-syntax": [
        "error",
        {
          selector: "CallExpression[callee.property.name=/^bypassSecurityTrust/]",
          message: "Do not bypass Angular DOM sanitization without an explicit justified exception.",
        },
      ],
    },
  },
  {
    files: ["tools/**/*.mjs", "browser/**/*.mjs"],
    rules: {
      "no-eval": "error",
      "no-implied-eval": "error",
      "no-new-func": "error",
    },
  },
  {
    files: ["src/**/*.spec.ts", "src/testing/**/*.ts", "src/app/testing/**/*.ts"],
    languageOptions: {
      parserOptions: { project: "./tsconfig.spec.json", tsconfigRootDir: import.meta.dirname },
    },
    plugins: { "@typescript-eslint": tseslint.plugin },
    rules: {
      "no-script-url": "off",
      "@typescript-eslint/no-unsafe-argument": "error",
      "@typescript-eslint/no-unsafe-assignment": "error",
      "@typescript-eslint/no-unsafe-call": "error",
      "@typescript-eslint/no-unsafe-member-access": "error",
      "@typescript-eslint/no-unsafe-return": "error",
      "no-restricted-syntax": [
        "error",
        {
          selector: "VariableDeclarator[definite=true]",
          message: "Settle a later value through deferred() or deferredCall(), or check it with defined().",
        },
        {
          selector: "PropertyDefinition[definite=true]",
          message: "Give the field a value, or declare it optional and check it with defined().",
        },
      ],
    },
  },
  {
    files: ["src/**/*.html"],
    extends: [...angular.configs.templateRecommended, ...angular.configs.templateAccessibility],
  },
);
