import { defineConfig } from "vite";

/** One self-contained ES module per card: `vite build --mode <card>`, with <card> one of the keys below. */
const entries: Record<string, string> = { boiler: "src/local-boiler-card.ts" };

/**
 * The bundle is installed as text (an inline dashboard resource), so it must contain no
 * control characters other than newlines. The minifier leaves a raw tab and form feed inside
 * lit-html's untagged template literals; writing them as escapes gives the same strings.
 */
const textSafe = {
  name: "text-safe-output",
  generateBundle(_: unknown, bundle: Record<string, { type: string; code?: string }>) {
    for (const chunk of Object.values(bundle)) {
      if (chunk.type !== "chunk" || chunk.code === undefined) continue;
      chunk.code = chunk.code
        .replace(/\t/g, "\\t")
        .replace(/\f/g, "\\f")
        .replace(/\r/g, "\\r")
        .replace(/\v/g, "\\v");
    }
  },
};

/**
 * Lit keeps css`` templates as written, indentation and comments included. Comments and runs of
 * whitespace can go, and the spaces around { } and ; and after : and ,. Quoted strings (content: "a  b") are kept
 * exactly, and a template with ${} parts is left alone: its pieces aren't whole CSS.
 */
export function compactCss(code: string): string {
  return code.replace(/\bcss`([^`]*)`/g, (whole, body: string) => {
    if (body.includes("${")) return whole;
    const out = body
      .split(/("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')/)
      .map((part, i) =>
        i % 2 === 1
          ? part
          : part
              .replace(/\/\*[\s\S]*?\*\//g, "")
              .replace(/\s+/g, " ")
              .replace(/\s*([{};])\s*/g, "$1")
              .replace(/([:,]) /g, "$1"),
      )
      .join("")
      .trim();
    return `css\`${out}\``;
  });
}

const compactStyles = {
  name: "compact-css",
  transform(code: string, id: string) {
    return /[\\/]src[\\/].*\.ts$/.test(id) && code.includes("css`") ? { code: compactCss(code), map: null } : null;
  },
};

export default defineConfig(({ mode }) => {
  const card = mode in entries ? mode : "boiler";
  return {
  plugins: [compactStyles, textSafe],
  build: {
    lib: {
      entry: entries[card]!,
      formats: ["es"],
      fileName: () => "switcher-heater-card.js",
    },
    outDir: "dist",
    emptyOutDir: false,
    minify: true,
    // Library mode keeps ES output readable; minify it in the bundler itself.
    rolldownOptions: { output: { minify: true } },
    target: "es2022",
    sourcemap: false,
    reportCompressedSize: true,
  },
  };
});
