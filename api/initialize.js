import { authUser, db, handler, httpErr, paystack } from "./_lib.js";

export default handler(async (req, res) => {
  if (req.method !== "POST") throw httpErr(405, "Use POST.");
  const u = await authUser(req);
  const { listingId, itemIndex } = req.body || {};
  const snap = await db.collection("listings").doc(String(listingId || "")).get();
  if (!snap.exists) throw httpErr(404, "This listing is no longer available.");
  const l = snap.data();
  if (l.uid === u.uid) throw httpErr(400, "You can't buy your own listing.");

  let price = l.priceNgn, title = l.title, image = l.image || "";
  if (Number.isInteger(itemIndex)) {
    const m = (l.media || [])[itemIndex];
    if (!m || !Number.isInteger(m.price) || m.price < 100) throw httpErr(400, "That item has no price.");
    price = m.price;
    if (m.label) title = `${l.title} - ${m.label}`.slice(0, 150);
    image = m.type === "image" ? m.url : m.poster || image;
  }
  if (!Number.isInteger(price) || price < 100) throw httpErr(400, "This listing has no payable price.");

  const seller = (await db.collection("users").doc(l.uid).get()).data() || {};
  if (!seller.subaccount) throw httpErr(400, "This seller has not set up payouts yet.");
  const site = process.env.SITE_URL || `https://${req.headers.host}`;
  const data = await paystack("/transaction/initialize", "POST", {
    email: u.email, amount: price * 100, subaccount: seller.subaccount, callback_url: site + "/",
    metadata: {
      listingId, amountKobo: price * 100, title, image, kind: l.kind,
      buyerId: u.uid, buyerName: u.name || "", sellerId: l.uid, sellerName: l.owner || "",
    },
  });
  res.json({ url: data.authorization_url });
});
