export const THEME_STORAGE_KEY = "desknaija.theme";
export const THEME_EVENT = "desknaija:themechange";

/**
 * Runs before React hydrates so the stored theme is applied on the very first
 * paint. The app defaults to the Platinum + Corporate Blue light theme; dark
 * mode remains available through the theme toggle.
 */
export const THEME_INIT_SCRIPT = `(function(){try{var k=${JSON.stringify(
  THEME_STORAGE_KEY,
)};var s=localStorage.getItem(k);var t=(s==="light"||s==="dark")?s:"light";var r=document.documentElement;r.classList.toggle("dark",t==="dark");r.style.colorScheme=t;}catch(e){}})();`;
