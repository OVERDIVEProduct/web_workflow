import { useSyncExternalStore } from "react";

export interface UserPreferences {
  language: "zh-TW" | "en";
  theme: "light" | "dark";
  toolbarPosition: "side" | "bottom";
}

export const defaultPreferences: UserPreferences = {
  language: "zh-TW",
  theme: "light",
  toolbarPosition: "side",
};

const STORAGE_KEY = "overdrive:preferences";
const listeners = new Set<() => void>();
function readPreferences(): UserPreferences {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as Partial<UserPreferences>;
    const oldTheme = localStorage.getItem("overdrive:theme");
    return {
      language: saved.language === "en" ? "en" : "zh-TW",
      theme: saved.theme === "dark" || (saved.theme !== "light" && oldTheme === "dark") ? "dark" : "light",
      toolbarPosition: saved.toolbarPosition === "bottom" ? "bottom" : "side",
    };
  } catch { return defaultPreferences; }
}

let current = readPreferences();
function applyDocumentPreferences() {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.theme = current.theme;
  document.documentElement.dataset.language = current.language;
}
applyDocumentPreferences();

export function getPreferences() { return current; }
export function subscribePreferences(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export function updatePreferences(changes: Partial<UserPreferences>) {
  current = { ...current, ...changes };
  applyDocumentPreferences();
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
    if (changes.theme) localStorage.setItem("overdrive:theme", changes.theme);
  } catch { /* Keep the in-memory preference active when storage is unavailable. */ }
  listeners.forEach(listener => listener());
}
export function usePreferences() {
  return useSyncExternalStore(subscribePreferences, getPreferences, () => defaultPreferences);
}
