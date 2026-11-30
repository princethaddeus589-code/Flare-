import { useEffect, useState } from "react";
import { collection, getDocs, onSnapshot, query, where } from "firebase/firestore";
import { db } from "./firebase.js";
import { api } from "./api.js";
import { Btn } from "./ui.jsx";

export const Stars = ({ value = 0, size = 16 }) => (
  <span className="stars" style={{ fontSize: size }} aria-label={`${value} out of 5`}>
    {[1, 2, 3, 4, 5].map((n) => <i key={n} className={n <= Math.round(value) ? "on" : ""}>★</i>)}
  </span>
);

// Small "★ 4.8 (12)" line for listing cards
export const Rating = ({ i }) => (i.ratingCount ? <p className="rate"><b>★ {i.ratingAvg}</b> <span>({i.ratingCount})</span></p> : null);

export function Reviews({ i, user, isAdmin, openAuth }) {
  const [list, setList] = useState([]);
  const [bought, setBought] = useState(false);
  const [rating, setRating] = useState(0); const [text, setText] = useState("");
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(""); const [editing, setEditing] = useState(false);

  useEffect(() => onSnapshot(query(collection(db, "reviews"), where("listingId", "==", i.id)),
    (s) => setList(s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0))),
    () => {}), [i.id]);

  useEffect(() => {
    setBought(false);
    if (!user) return;
    getDocs(query(collection(db, "orders"), where("buyerId", "==", user.uid)))
      .then((s) => setBought(s.docs.some((d) => d.data().listingId === i.id))).catch(() => {});
  }, [user, i.id]);

  const n = list.length;
  const avg = n ? list.reduce((s, r) => s + r.rating, 0) / n : 0;
  const dist = [5, 4, 3, 2, 1].map((s) => [s, list.filter((r) => r.rating === s).length]);
  const mine = user ? list.find((r) => r.uid === user.uid) : null;

  const save = async (e) => {
    e.preventDefault();
    if (!rating) return setErr("Tap the stars to rate.");
    setBusy(true); setErr("");
    try { await api("review", { action: "save", listingId: i.id, rating, text }); setEditing(false); setText(""); setRating(0); }
    catch (x) { setErr(x.message); }
    setBusy(false);
  };
  const remove = async (r) => {
    if (!confirm("Delete this review?")) return;
    try { await api("review", { action: "delete", reviewId: r.id }); } catch (x) { setErr(x.message); }
  };
  const edit = (r) => { setRating(r.rating); setText(r.text); setEditing(true); };

  return (
    <section className="rv">
      <div className="rv-head">
        <h3>Reviews</h3>
        {n > 0 && <span><b>{avg.toFixed(1)}</b><Stars value={avg} /><small>({n})</small></span>}
      </div>

      {n > 0 && (
        <div className="rv-dist">
          {dist.map(([s, c]) => (
            <div key={s}><small>{s}★</small><div className="rv-bar"><i style={{ width: (n ? (c / n) * 100 : 0) + "%" }} /></div><small>{c}</small></div>
          ))}
        </div>
      )}

      {!user && <button className="rv-link" onClick={openAuth}>Sign in to review this</button>}
      {user && user.uid !== i.uid && !bought && !mine && <p className="rv-note">Only customers who bought this can leave a review.</p>}

      {user && bought && (!mine || editing) && (
        <form className="rv-form" onSubmit={save}>
          <b>{mine ? "Edit your review" : "How good was it?"}</b>
          <div className="rv-pick">
            {[1, 2, 3, 4, 5].map((s) => <button type="button" key={s} className={s <= rating ? "on" : ""} aria-label={`${s} stars`} onClick={() => setRating(s)}>★</button>)}
          </div>
          <textarea rows={4} maxLength={1000} placeholder="Tell others about the quality, delivery and if you would buy again." value={text} onChange={(e) => setText(e.target.value)} required />
          {err && <p className="msg err">{err}</p>}
          <Btn type="submit" className="block" disabled={busy}>{busy ? "Saving…" : mine ? "Save changes" : "Post review"}</Btn>
          {editing && <button type="button" className="rv-act" onClick={() => { setEditing(false); setErr(""); }}>Cancel</button>}
        </form>
      )}
      {err && !(user && bought && (!mine || editing)) && <p className="msg err">{err}</p>}

      {n === 0 && <p className="rv-note">No reviews yet.</p>}
      {list.map((r) => (
        <div className="rv-item" key={r.id}>
          <div className="rv-top"><b>{r.name}</b><Stars value={r.rating} size={14} /></div>
          <div className="rv-meta">
            <span className="rv-ver">Verified purchase</span>
            <span>{r.createdAt ? new Date(r.createdAt.seconds * 1000).toLocaleDateString() : "just now"}</span>
            {user && r.uid === user.uid && <button className="rv-act" onClick={() => edit(r)}>Edit</button>}
            {user && (r.uid === user.uid || isAdmin) && <button className="rv-act red" onClick={() => remove(r)}>Delete</button>}
          </div>
          <p>{r.text}</p>
        </div>
      ))}
    </section>
  );
}

export function SellerReviews({ user, items, onOpen }) {
  const [list, setList] = useState([]);
  useEffect(() => onSnapshot(query(collection(db, "reviews"), where("sellerId", "==", user.uid)),
    (s) => setList(s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0))),
    () => {}), [user.uid]);

  const byId = Object.fromEntries(items.map((x) => [x.id, x]));
  const n = list.length;
  const avg = n ? list.reduce((s, r) => s + r.rating, 0) / n : 0;

  return (<>
    <div className="sec"><h3>Reviews on my products</h3></div>
    {n === 0 ? <p className="rv-note">No reviews yet. When customers review what you sell, they appear here.</p> : (<>
      <div className="rv-sum"><b>{avg.toFixed(1)}</b><Stars value={avg} size={18} /><small>{n} {n === 1 ? "review" : "reviews"}</small></div>
      {list.map((r) => {
        const l = byId[r.listingId];
        const fresh = r.createdAt && Date.now() - r.createdAt.seconds * 1000 < 3 * 86400000;
        return (
          <div className="rv-card" key={r.id}>
            <div className="rv-top"><b>{r.name}</b><Stars value={r.rating} size={14} /></div>
            <button className="rv-prod" disabled={!l} onClick={() => l && onOpen(l)}>{l ? l.title : r.listingTitle || "Product"}</button>
            <p>{r.text}</p>
            <div className="rv-meta">
              <span className="rv-ver">Verified purchase</span>
              {fresh && <span className="rv-new">New</span>}
              <span>{r.createdAt ? new Date(r.createdAt.seconds * 1000).toLocaleDateString() : "just now"}</span>
            </div>
          </div>
        );
      })}
    </>)}
  </>);
}
