import admin from "firebase-admin";
import { authUser, db, handler, httpErr } from "./_lib.js";

const isAdmin = (u) =>
  u.email_verified &&
  ("princethaddeus589@gmail.com," + (process.env.ADMIN_EMAILS || "")).split(",").map((s) => s.trim().toLowerCase()).filter(Boolean).includes((u.email || "").toLowerCase());

// Recalculates the average stars stored on the listing
async function refresh(listingId) {
  const snap = await db.collection("reviews").where("listingId", "==", listingId).limit(500).get();
  const n = snap.size;
  const sum = snap.docs.reduce((s, d) => s + (d.data().rating || 0), 0);
  const ref = db.collection("listings").doc(listingId);
  if ((await ref.get()).exists) await ref.update({ ratingCount: n, ratingAvg: n ? Math.round((sum / n) * 10) / 10 : 0 });
}

export default handler(async (req, res) => {
  if (req.method !== "POST") throw httpErr(405, "Use POST.");
  const u = await authUser(req);
  const { action, listingId, reviewId, rating, text } = req.body || {};

  if (action === "delete") {
    const ref = db.collection("reviews").doc(String(reviewId || ""));
    const s = await ref.get();
    if (!s.exists) throw httpErr(404, "Review not found.");
    const r = s.data();
    if (r.uid !== u.uid && !isAdmin(u)) throw httpErr(403, "You can only delete your own review.");
    await ref.delete();
    await refresh(r.listingId);
    return res.json({ ok: true });
  }

  if (action !== "save") throw httpErr(400, "Unknown request.");
  const lid = String(listingId || "");
  const stars = Number(rating);
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) throw httpErr(400, "Tap the stars to choose a rating from 1 to 5.");
  const body = String(text || "").trim();
  if (body.length < 3) throw httpErr(400, "Write a short review (at least 3 characters).");
  if (body.length > 1000) throw httpErr(400, "Reviews can be up to 1000 characters.");

  const listing = await db.collection("listings").doc(lid).get();
  if (!listing.exists) throw httpErr(404, "This listing is no longer available.");
  const bought = await db.collection("orders").where("buyerId", "==", u.uid).where("listingId", "==", lid).limit(1).get();
  if (bought.empty) throw httpErr(403, "Only customers who bought this can review it.");

  const au = await admin.auth().getUser(u.uid);
  const ref = db.collection("reviews").doc(`${lid}_${u.uid}`);
  const prev = await ref.get();
  await ref.set({
    listingId: lid, listingTitle: listing.data().title, sellerId: listing.data().uid,
    rating: stars, text: body, verified: true,
    createdAt: prev.exists ? prev.data().createdAt : admin.firestore.FieldValue.serverTimestamp(),
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
  });
  await refresh(lid);
  res.json({ ok: true });
});
