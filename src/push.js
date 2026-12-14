import { getMessaging, getToken, isSupported } from "firebase/messaging";
import { app } from "./firebase.js";
import { api } from "./api.js";

const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
const standalone = () => window.matchMedia?.("(display-mode: standalone)").matches || window.navigator.standalone;

// "unsupported" | "needs-install" | "default" | "granted" | "denied"
export async function pushState() {
  if (!("Notification" in window)) return isIOS && !standalone() ? "needs-install" : "unsupported";
  if (!("serviceWorker" in navigator) || !(await isSupported().catch(() => false))) return "unsupported";
  return Notification.permission;
}

export async function enablePush(prompt = true) {
  if (Notification.permission !== "granted") {
    if (!prompt) return;
    const p = await Notification.requestPermission();
    if (p !== "granted") throw new Error("Notifications are blocked. Allow them for Flare in your phone settings.");
  }
  const cfg = new URLSearchParams({
    apiKey: import.meta.env.VITE_FIREBASE_API_KEY, authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID, appId: import.meta.env.VITE_FIREBASE_APP_ID,
    messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  });
  const reg = await navigator.serviceWorker.register("/firebase-messaging-sw.js?" + cfg);
  await navigator.serviceWorker.ready;
  const token = await getToken(getMessaging(app), { vapidKey: import.meta.env.VITE_FIREBASE_VAPID_KEY, serviceWorkerRegistration: reg });
  if (!token) throw new Error("Could not turn on notifications on this device.");
  await api("push", { action: "register", token });
  localStorage.setItem("flare-push-token", token);
}

export async function disablePush() {
  const token = localStorage.getItem("flare-push-token");
  localStorage.removeItem("flare-push-token");
  if (token) await api("push", { action: "unregister", token }).catch(() => {});
}
