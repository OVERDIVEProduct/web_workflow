import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import "./features/preferences/preferences";
import App from "./app/App";
import "@xyflow/react/dist/style.css";
import "./styles/global.css";
import "./styles/selectOptions.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
