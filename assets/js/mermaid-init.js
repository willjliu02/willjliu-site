/* global mermaid */
function runMermaid() {
  if (typeof mermaid === "undefined") return;
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
  });
  const nodes = document.querySelectorAll("pre.mermaid");
  if (!nodes.length) return;
  return mermaid.run({ nodes });
}

window.__runMermaid = runMermaid;