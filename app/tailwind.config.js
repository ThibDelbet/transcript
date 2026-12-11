/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: { sans: ["Plus Jakarta Sans Variable", "system-ui", "sans-serif"] },
      colors: {
        // The night blue of the icon, from the deepest surface up.
        ink: { 950: "#060C18", 900: "#0A1324", 850: "#0E1A30", 800: "#13223D", 700: "#1C2F52", 600: "#294372" },
        spark: "#FCD34D"
      },
      keyframes: {
        "fade-in": { from: { opacity: 0, transform: "translateY(4px)" }, to: { opacity: 1, transform: "translateY(0)" } }
      },
      animation: { "fade-in": "fade-in 0.2s ease-out" }
    }
  },
  plugins: []
}
