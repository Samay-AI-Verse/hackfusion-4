import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        civic: {
          50: "#f4f6f9",
          100: "#edf2fa",
          700: "#5a8bd6",
          800: "#1b1d22",
          900: "#121316",
        },
        jansparsh: {
          canvas: "#f4f6f9",
          sidebar: "#121316",
          sidebarSoft: "#1b1d22",
          ink: "#14161a",
          muted: "#6e7682",
          blue: "#8fb3e8",
          blueSoft: "#eaf1fb",
          pink: "#e5b3ce",
          pinkSoft: "#f9edf4",
          mint: "#3fb86a",
          mintSoft: "#e3f5e8",
          amber: "#f3c44e",
          amberSoft: "#fef5dc",
        },
      },
      fontFamily: {
        sans: ["var(--font-plus-jakarta-sans)", "system-ui", "-apple-system", "sans-serif"],
      },
    },
  },
  plugins: [],
};

export default config;
