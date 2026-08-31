import React, { createContext, useContext, useEffect, useState } from "react";

export type Theme = "light" | "dark";

export function resolveStoredTheme(storedTheme: string | null, defaultTheme: Theme): Theme {
  return storedTheme === "light" || storedTheme === "dark" ? storedTheme : defaultTheme;
}

interface ThemeContextType {
  theme: Theme;
  toggleTheme?: () => void;
  switchable: boolean;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

interface ThemeProviderProps {
  children: React.ReactNode;
  defaultTheme?: Theme;
  switchable?: boolean;
}

export function ThemeProvider({
  children,
  defaultTheme = "light",
  switchable = false,
}: ThemeProviderProps) {
  const [theme, setTheme] = useState<Theme>(() => {
    if (switchable) {
      return resolveStoredTheme(localStorage.getItem("theme"), defaultTheme);
    }
    return defaultTheme;
  });

  useEffect(() => {
    const root = document.documentElement;
    if (theme === "dark") {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }

    if (switchable) {
      localStorage.setItem("theme", theme);
    }
  }, [theme, switchable]);

  const value: ThemeContextType = switchable
    ? {
        theme,
        toggleTheme: () => {
          setTheme(previousTheme => (previousTheme === "light" ? "dark" : "light"));
        },
        switchable,
      }
    : { theme, switchable };

  return (
    <ThemeContext.Provider value={value}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error("useTheme must be used within ThemeProvider");
  }
  return context;
}
