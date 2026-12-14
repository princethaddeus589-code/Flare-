import admin from "firebase-admin";
import { authUser, db, handler, httpErr } from "./_lib.js";

const site = (req) => process.env.SITE_URL || `https://${req.headers.host}`;

async function notify(uid, { title, body, url, tag, urgent }) {
  const snap = await db.collection("pushTokens").where("uid", "==", uid).limit(10).get();
  const tokens = snap.docs.map((d) => d.id);
  if (!tokens.length) return;
  const r = await admin.messaging().sendEachForMulticast({
    tokens,
    notification: { title, body },
    data: { url },
    webpush: {
      headers: urgent ? { Urgency: "high", TTL: "60" } : { TTL: "86400" },
      fcmOptions: { link: url },
      notification: { icon: "/icon-192.png", tag },
    },
  });
  const dead = ["messaging/registration-token-not-registered", "messaging/invalid-registration-token"];
  await Promise.all(r.responses.map((x, i) => (!x.success && dead.includes(x.error?.code) ? db.collection("pushTokens").doc(tokens[i]).delete() : null)));
}

export default handler(async (req, res) => {
  if (req.method !== "POST") throw httpErr(405, "Use POST.");
  const u = await authUser(req);
  const b = req.body || {};

  if (b.action === "register") {
    const token = String(b.token || "");
    if (token.length < 20 || token.length > 2000) throw httpErr(400, "Bad token.");
    await db.collection("pushTokens").doc(token).set({ uid: u.uid, at: admin.firestore.FieldValue.serverTimestamp() });
    return res.json({ ok: true });
  }

  if (b.action === "unregister") {
    const ref = db.collection("pushTokens").doc(String(b.token || ""));
    const s = await ref.get();
    if (s.exists && s.data().uid === u.uid) await ref.delete();
    return res.json({ ok: true });
  }

  if (b.action === "ice") {
    const base = [{ urls: ["stun:stun.l.google.com:19302"] }];
    const d = process.env.METERED_DOMAIN, k = process.env.METERED_API_KEY;
    if (!d || !k) return res.json({ iceServers: base });
    try {
      const r = await fetch(`https://${d}/api/v1/turn/credentials?apiKey=${encodeURIComponent(k)}`);
      const list = await r.json();
      return res.json({ iceServers: Array.isArray(list) ? [...base, ...list] : base });
    } catch { return res.json({ iceServers: base }); }
  }

  if (b.action === "message") {
    const chatId = String(b.chatId || "");
    const chat = await db.collection("chats").doc(chatId).get();
    if (!chat.exists || !chat.data().members.includes(u.uid)) throw httpErr(403, "Not your chat.");
    const to = chat.data().members.find((m) => m !== u.uid);
    const last = await chat.ref.collection("messages").orderBy("createdAt", "desc").limit(1).get();
    if (last.empty) return res.json({ sent: false });
    const m = last.docs[0], md = m.data();
    if (md.from !== u.uid || md.notified) return res.json({ sent: false });
    if (Date.now() - (md.createdAt?.toMillis?.() || 0) > 2 * 60 * 1000) return res.json({ sent: false });
    const blockedMe = await db.collection("blocks").doc(`${to}_${u.uid}`).get();
    if (blockedMe.exists) return res.json({ sent: false });
    await m.ref.update({ notified: true });
    const name = (await admin.auth().getUser(u.uid)).displayName || "Someone";
    const body = md.kind === "image" ? "📷 Photo" : md.kind === "video" ? "🎬 Video" : md.kind === "audio" ? "🎤 Voice note" : md.kind === "file" ? "📎 " + (md.name || "File") : String(md.text || "").slice(0, 100);
    await notify(to, { title: name, body, url: `${site(req)}/?chat=${u.uid}`, tag: "chat-" + chatId });
    return res.json({ sent: true });
  }

  if (b.action === "call") {
    const call = await db.collection("calls").doc(String(b.callId || "")).get();
    if (!call.exists) throw httpErr(404, "Call not found.");
    const c = call.data();
    if (c.callerId !== u.uid || c.status !== "ringing") throw httpErr(403, "Not allowed.");
    if (c.pushed) return res.json({ sent: false });
    await call.ref.update({ pushed: true });
    await notify(c.calleeId, { title: `${c.callerName || "Someone"} is calling you`, body: "Tap to answer on Flare", url: site(req) + "/", tag: "call-" + call.id, urgent: true });
    return res.json({ sent: true });
  }

  throw httpErr(400, "Unknown request.");
});
