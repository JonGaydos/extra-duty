import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

// eslint-config-next 16 ships flat configs, so they are spread in directly (no FlatCompat).
const eslintConfig = [
  { ignores: [".next/**", ".next-e2e/**", "node_modules/**", "coverage/**", "playwright-report/**", "test-results/**", ".local-preview/**", "next-env.d.ts"] },
  ...nextVitals,
  ...nextTypescript,
  {
    // React Compiler rules that eslint-config-next 16 turns on as errors. The code they flag (a ref read while
    // drawing, state set in an effect, the clock read while drawing) works today; they stay visible as warnings until
    // that code is reworked on its own, rather than inside an unrelated change.
    rules: {
      "react-hooks/refs": "warn",
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/purity": "warn",
      "react-hooks/immutability": "warn",
    },
  },
  {
    // Test helpers are not React components; the hook rules do not apply to them.
    files: ["tests/**/*.{ts,tsx}"],
    rules: { "react-hooks/immutability": "off", "react-hooks/refs": "off", "react-hooks/set-state-in-effect": "off", "react-hooks/purity": "off" },
  },
];

export default eslintConfig;
