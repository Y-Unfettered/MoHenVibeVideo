// Native HyperFrames theme preference helpers. A host such as MoHen owns its
// document palette and may hide the native toggle without changing preferences.
import { useSyncExternalStore } from "react";
import {
  readStudioUiPreferences,
  writeStudioUiPreferences,
  type StudioTheme,
} from "./studioUiPreferences";

export function savedStudioTheme(): StudioTheme {
  return readStudioUiPreferences().theme ?? "light";
}

export function shownStudioTheme(): StudioTheme {
  return document.documentElement.dataset.theme === "paper" ? "light" : "dark";
}

export function setStudioTheme(theme: StudioTheme): void {
  writeStudioUiPreferences({ theme });
  const root = document.documentElement;
  if (theme === "light") root.dataset.theme = "paper";
  else delete root.dataset.theme;
}

function subscribe(listener: () => void): () => void {
  const observer = new MutationObserver(listener);
  observer.observe(document.documentElement, { attributeFilter: ["data-theme"] });
  return () => observer.disconnect();
}

export function useShownStudioTheme(): StudioTheme {
  return useSyncExternalStore(subscribe, shownStudioTheme);
}
