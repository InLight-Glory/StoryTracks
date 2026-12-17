export const visitorCookieName = "storytracks-local";

// Run before React or theme/font preferences read local storage. Projects live
// separately in IndexedDB (or the PHP/desktop store) and are never cleared here.
export function initializeVisitor() {
  if (window.__TAURI_INTERNALS__) return;
  try {
    const remembered = document.cookie
      .split(";")
      .some((cookie) => cookie.trim().startsWith(`${visitorCookieName}=`));
    if (!remembered) {
      for (let index = localStorage.length - 1; index >= 0; index--) {
        const key = localStorage.key(index);
        if (key?.startsWith("storytracks-")) localStorage.removeItem(key);
      }
    }
    // Refresh the persistent marker on visits; closing the browser is not a reset.
    document.cookie = `${visitorCookieName}=1; Path=/; Max-Age=34560000; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
  } catch {
    // Browsers that restrict storage can still open the application.
  }
}
