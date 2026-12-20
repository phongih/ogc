// OGC Platform web entry (ADR-040). No mock adapter, no synthetic fixture is imported here.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../design/tokens.css";
import "../index.css";
import { App } from "./App";
import { setupPwa } from "./pwa/install";

setupPwa();

const el = document.getElementById("root");
if (!el) throw new Error("#root not found");
createRoot(el).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
