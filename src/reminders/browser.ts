import type { Channel, Message } from "./channel.ts";

export type Permission = "granted" | "denied" | "default" | "needs-install" | "unsupported";

export function permission(): Permission {
  if (typeof Notification !== "undefined") return Notification.permission;
  if (typeof navigator === "undefined") return "unsupported";
  // iPhone and iPad expose notifications only to apps opened from the Home Screen.
  const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const installed = typeof matchMedia !== "undefined" && matchMedia("(display-mode: standalone)").matches;
  return apple && !installed ? "needs-install" : "unsupported";
}

// Call this directly from a click or tap. Safari rejects any other request.
export async function requestPermission(): Promise<Permission> {
  if (permission() === "default") {
    try { await Notification.requestPermission(); } catch { /* The current permission still applies. */ }
  }
  return permission();
}

export const browserChannel: Channel = {
  async deliver({ tag, title, body, url }: Message) {
    if (permission() !== "granted") return false;
    const options = { tag, body, icon: "/icon-192.png", data: { url } };
    try {
      // Phones only allow notifications through a service worker.
      const registration = await navigator.serviceWorker?.getRegistration();
      if (registration?.active) {
        await registration.showNotification(title, options);
        return true;
      }
    } catch { /* Try the page itself. */ }
    try {
      const shown = new Notification(title, options);
      shown.onclick = () => {
        window.focus();
        shown.close();
        window.dispatchEvent(new CustomEvent("daymark-reminder", {detail:{tag, target:
          tag.startsWith("check-in:") ? "check-in" : tag.startsWith('["deadline",') || tag.startsWith('["overdue",') ? "deadline" : "reminders"
        }}));
      };
      return true;
    } catch {
      return false;
    }
  },
};
