import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: ["dist/**", "node_modules/**", "src-tauri/**", "artifacts/**", "docs/**"],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    plugins: { "react-hooks": reactHooks },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "off",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
    },
  },
  // Size ceilings. A module that hits one splits work out instead of raising it.
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/**/*.test.{ts,tsx}", "src/i18n/**"],
    rules: { "max-lines": ["error", { max: 1200 }] },
  },
  // useChat is still over the general ceiling. This one only goes down.
  {
    files: ["src/ui/useChat.ts"],
    rules: { "max-lines": ["error", { max: 1900 }] },
  },
  {
    files: ["mock/**", "scripts/**"],
    languageOptions: { globals: globals.node },
    rules: { "@typescript-eslint/no-unused-vars": "off" },
  },
);
