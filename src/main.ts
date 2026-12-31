import { mount } from "svelte";
import App from "./App.svelte";
import "./styles/tailwind.css";
import "./styles/design-system.css";
import "./styles.css";
import { initializeTheme } from "./app/theme.svelte.js";
import macIcon from "../src-tauri/icons/macos.png";

if (import.meta.env.MC_MACOS) {
  const favicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (favicon) favicon.href = macIcon;
}
initializeTheme();
const target = document.getElementById("root");
if (!target) throw new Error("Application mount point is missing");
mount(App, { target });
