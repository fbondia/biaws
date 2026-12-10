import assert from "node:assert/strict";
import { mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";

import react from "@vitejs/plugin-react";
import { JSDOM } from "jsdom";
import { build } from "vite";

test("preview preserves paragraph line breaks and copies code without opening the fullscreen dialog", async () => {
  const outputDirectory = await mkdtemp(join(tmpdir(), "biaws-markdown-ui-"));
  const dom = new JSDOM("<!doctype html><div id=app></div>", {
    url: "https://biaws.example.test",
  });
  const copiedValues = [];
  Object.defineProperty(dom.window.navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (value) => copiedValues.push(value) },
  });
  const previous = Object.fromEntries(
    ["document", "navigator", "window", "IS_REACT_ACT_ENVIRONMENT"].map((name) => [
      name,
      Object.getOwnPropertyDescriptor(globalThis, name),
    ]),
  );
  Object.defineProperties(globalThis, {
    document: { configurable: true, value: dom.window.document },
    navigator: { configurable: true, value: dom.window.navigator },
    window: { configurable: true, value: dom.window },
  });
  const previousNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = "development";
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;

  try {
    await symlink(join(process.cwd(), "node_modules"), join(outputDirectory, "node_modules"), "dir");
    await build({
      configFile: false,
      logLevel: "silent",
      plugins: [react()],
      define: { "process.env.NODE_ENV": '"development"' },
      build: {
        emptyOutDir: false,
        rollupOptions: { external: ["react", "react-dom", "react-dom/client", "react/jsx-runtime"] },
        lib: {
          entry: join(process.cwd(), "test/fixtures/MarkdownPreviewHarness.jsx"),
          fileName: "markdown-preview-harness",
          formats: ["cjs"],
        },
        outDir: outputDirectory,
      },
    });
    const { act, mountMarkdownPreview } = (
      await import(pathToFileURL(join(outputDirectory, "markdown-preview-harness.cjs")))
    ).default;
    const source = "const answer = 42;";
    let harness;
    await act(async () => {
      harness = mountMarkdownPreview(
        document.getElementById("app"),
        "## Identificação e idade\n**Nome:** Ana\n**Idade nas anotações:** 32 anos\n**Estado narrativo:** morador/personagem de interesse, com disponibilidade a verificar\n\nOutro parágrafo.",
      );
    });

    assert.equal(document.querySelector("h2").textContent, "Identificação e idade");
    const paragraphs = document.querySelectorAll(".markdownPreview p");
    assert.equal(paragraphs.length, 2);
    assert.equal(
      paragraphs[0].innerHTML,
      "<strong>Nome:</strong> Ana<br><strong>Idade nas anotações:</strong> 32 anos<br><strong>Estado narrativo:</strong> morador/personagem de interesse, com disponibilidade a verificar",
    );
    assert.equal(paragraphs[1].textContent, "Outro parágrafo.");

    await act(async () => harness.update(`\`\`\`js\n${source}\n\`\`\``));

    const copyButton = document.querySelector(".markdownBlockCopyButton");
    assert.ok(copyButton);
    assert.equal(document.querySelector('[role="dialog"]'), null);

    await act(async () => copyButton.click());

    assert.deepEqual(copiedValues, [source]);
    assert.equal(copyButton.getAttribute("aria-label"), "Código copiado");
    assert.equal(document.querySelector('[role="dialog"]'), null);
    await act(async () => harness.root.unmount());
  } finally {
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
    for (const [name, descriptor] of Object.entries(previous)) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
    dom.window.close();
    await rm(outputDirectory, { force: true, recursive: true });
  }
});
