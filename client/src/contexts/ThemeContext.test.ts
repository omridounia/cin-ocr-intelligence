import { describe, expect, it } from "vitest";
import { resolveStoredTheme } from "./ThemeContext";

describe("resolveStoredTheme", () => {
  it("restaure un choix clair ou sombre déjà enregistré", () => {
    expect(resolveStoredTheme("dark", "light")).toBe("dark");
    expect(resolveStoredTheme("light", "dark")).toBe("light");
  });

  it("revient au thème par défaut lorsqu’une valeur locale est invalide", () => {
    expect(resolveStoredTheme("sepia", "light")).toBe("light");
    expect(resolveStoredTheme(null, "dark")).toBe("dark");
  });
});
