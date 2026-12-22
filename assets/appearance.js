// Runs before the first paint so that saved theme and text size do not flash.
(() => {
  const read = key => { try { return localStorage.getItem(key); } catch { return null; } };
  const root = document.documentElement, theme = read("ak-bible-theme"), size = Number(read("ak-bible-scripture-font-size"));
  root.dataset.theme = ["classic", "classic-dark"].includes(theme) ? theme
    : matchMedia("(prefers-color-scheme: dark)").matches ? "classic-dark" : "classic";
  if (size >= 10 && size <= 40) root.style.setProperty("--scripture-font-size", `${size}px`);
})();
