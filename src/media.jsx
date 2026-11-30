import { useEffect, useRef, useState } from "react";
import { upload } from "@vercel/blob/client";
import { api, naira } from "./api.js";

const MAX_FILES = 6, MAX_IMG = 25 * 1024 * 1024, MAX_VID = 50 * 1024 * 1024;

export const opt = (u = "") => u;
export const itemsOf = (i) => (i.media && i.media.length ? i.media : i.image ? [{ url: i.image, type: "image" }] : []);
const thumbOf = (m) => (m.type === "video" ? m.poster || "" : m.url);
export const coverOf = (media) => {
  const m = media.find((x) => x.type === "image") || media.find((x) => x.poster);
  return m ? thumbOf(m) : "";
};
// Removes empty values (Firestore rejects undefined) and keeps prices only for products
export const cleanMedia = (media, withPrices) => media.map((m) => {
  const o = { url: m.url, type: m.type };
  if (m.poster) o.poster = m.poster;
  if (withPrices && m.type === "image") {
    if (Number.isInteger(m.price) && m.price >= 100) o.price = m.price;
    if (m.label && m.label.trim()) o.label = m.label.trim().slice(0, 60);
  }
  return o;
});

async function shrink(file) {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    const s = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.85));
    return blob && blob.size < file.size ? new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" }) : file;
  } catch { return file; }
}

function makePoster(file) {
  return new Promise((resolve) => {
    const v = document.createElement("video");
    v.muted = true; v.playsInline = true; v.preload = "metadata"; v.src = URL.createObjectURL(file);
    const done = (b) => { URL.revokeObjectURL(v.src); resolve(b); };
    v.onloadeddata = () => { v.currentTime = Math.min(0.5, (v.duration || 1) / 2); };
    v.onseeked = () => {
      const c = document.createElement("canvas");
      const s = Math.min(1, 800 / (v.videoWidth || 800));
      c.width = Math.round(v.videoWidth * s); c.height = Math.round(v.videoHeight * s);
      c.getContext("2d").drawImage(v, 0, 0, c.width, c.height);
      c.toBlob(done, "image/jpeg", 0.8);
    };
    v.onerror = () => done(null);
    setTimeout(() => done(null), 8000);
  });
}

async function send(file, onPct) {
  const { ticket, uid } = await api("upload-ticket", {});
  const name = (file.name || "file").replace(/[^\w.-]+/g, "_").slice(-60);
  const blob = await upload(`flare/${uid}/${name}`, file, {
    access: "public", handleUploadUrl: "/api/blob-upload", clientPayload: ticket,
    contentType: file.type || undefined, onUploadProgress: (p) => onPct(Math.round(p.percentage)),
  });
  return blob.url;
}

/* ---------- Seller: add photos, each with its own name and price ---------- */
export function MediaPicker({ media, setMedia, setBusy, showPrice, required }) {
  const input = useRef(); const [pct, setPct] = useState(null); const [err, setErr] = useState("");
  const update = (k, patch) => setMedia((prev) => prev.map((m, j) => (j === k ? { ...m, ...patch } : m)));

  const pick = async (e) => {
    const files = [...e.target.files]; e.target.value = "";
    setErr(""); setBusy(true);
    let count = media.length, hasVid = media.some((m) => m.type === "video");
    try {
      for (const file of files) {
        const vid = file.type.startsWith("video"), img = file.type.startsWith("image");
        if (!vid && !img) { setErr("Only photos and videos are allowed."); continue; }
        if (count >= MAX_FILES) { setErr(`You can add up to ${MAX_FILES} files.`); break; }
        if (vid && hasVid) { setErr("Add one video per listing."); continue; }
        if (file.size > (vid ? MAX_VID : MAX_IMG)) { setErr(vid ? "Videos must be under 50 MB." : "Photos must be under 25 MB."); continue; }
        setPct(0);
        let item;
        if (vid) {
          const url = await send(file, setPct);
          const pb = await makePoster(file);
          const poster = pb ? await send(new File([pb], "cover.jpg", { type: "image/jpeg" }), () => {}) : "";
          item = { url, type: "video", poster };
          hasVid = true;
        } else {
          item = { url: await send(await shrink(file), setPct), type: "image" };
        }
        setMedia((prev) => [...prev, item]); count += 1;
      }
    } catch (x) { setErr(x.message || "Upload failed. Try again."); }
    setPct(null); setBusy(false);
  };

  return (
    <div className="mp">
      <div className="mp-head"><b>Photos and video{required ? " *" : ""}</b><small>{media.length}/{MAX_FILES}</small></div>
      {showPrice && <small className="mp-tip">Selling different items? Add a name and price under each photo. Buyers pick the one they want.</small>}
      {media.map((m, k) => (
        <div className="mp-row" key={m.url}>
          <div className="mp-th">
            {thumbOf(m) ? <img src={thumbOf(m)} alt="" /> : <span>🎬</span>}
            {m.type === "video" && <i className="mp-play">▶</i>}
          </div>
          <div className="mp-fields">
            {m.type === "video" ? <small>Video</small> : showPrice ? (<>
              <input placeholder="Name (optional), e.g. Black and yellow tee" value={m.label || ""} maxLength={60} onChange={(e) => update(k, { label: e.target.value })} />
              <div className="mp-price"><span>₦</span>
                <input inputMode="numeric" placeholder="Price for this photo" value={m.price || ""} onChange={(e) => { const d = e.target.value.replace(/\D/g, ""); update(k, { price: d ? parseInt(d, 10) : undefined }); }} />
              </div></>) : <small>Photo</small>}
          </div>
          <button type="button" className="mp-x" aria-label="Remove" onClick={() => setMedia((prev) => prev.filter((_, j) => j !== k))}>×</button>
        </div>
      ))}
      {media.length < MAX_FILES && (
        <button type="button" className="mp-add2" disabled={pct !== null} onClick={() => input.current.click()}>
          {pct !== null ? `Uploading ${pct}%` : media.length ? "+ Add another photo or video" : "+ Add photo or video"}
        </button>
      )}
      <input ref={input} type="file" accept="image/*,video/*" multiple hidden onChange={pick} />
      {err && <p className="msg err">{err}</p>}
    </div>
  );
}

/* ---------- Buyer: gallery, item chooser, full-screen viewer ---------- */
export function Gallery({ i, onOpen }) {
  const items = itemsOf(i);
  if (!items.length) return null;
  return (
    <div className="gallery">
      {items.map((m, k) => (
        <div className="gal-item" key={m.url} onClick={() => onOpen(k)}>
          {thumbOf(m) ? <img src={thumbOf(m)} alt="" onError={(e) => (e.currentTarget.style.display = "none")} /> : <span className="gal-vid">🎬</span>}
          {m.type === "video" && <i className="mp-play">▶</i>}
          {m.price ? <span className="gal-price">{naira(m.price)}</span> : null}
          {items.length > 1 && <span className="gal-count">{k + 1}/{items.length}</span>}
        </div>
      ))}
    </div>
  );
}

export function ItemPicker({ items, sel, setSel }) {
  const priced = items.map((m, k) => ({ m, k })).filter(({ m }) => m.price);
  if (priced.length < 2) return null;
  return (
    <div className="pick">
      <b>Choose an item</b>
      {priced.map(({ m, k }) => (
        <button type="button" key={m.url} className={`pick-row ${sel === k ? "on" : ""}`} onClick={() => setSel(k)}>
          <span className="pick-th">{thumbOf(m) ? <img src={thumbOf(m)} alt="" /> : "🎬"}</span>
          <span className="pick-t">{m.label || `Item ${k + 1}`}</span>
          <span className="pick-p">{naira(m.price)}</span>
          <i className="pick-dot" />
        </button>
      ))}
    </div>
  );
}

export function Lightbox({ items, start = 0, onClose }) {
  const box = useRef(); const [n, setN] = useState(start);
  useEffect(() => {
    const prev = document.body.style.overflow; document.body.style.overflow = "hidden";
    const key = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    if (box.current) box.current.scrollLeft = start * box.current.clientWidth;
    return () => { document.body.style.overflow = prev; window.removeEventListener("keydown", key); };
  }, []);
  const cur = items[n];
  return (
    <div className="lb" role="dialog" aria-label="Photo viewer">
      <button className="lb-x" aria-label="Close" onClick={onClose}>×</button>
      <div className="lb-track" ref={box} onScroll={(e) => setN(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))}>
        {items.map((m) => (
          <figure className="lb-slide" key={m.url} onClick={onClose}>
            {m.type === "video"
              ? <video src={m.url} poster={m.poster || undefined} controls playsInline onClick={(e) => e.stopPropagation()} />
              : <img src={m.url} alt={m.label || ""} onClick={(e) => e.stopPropagation()} />}
          </figure>
        ))}
      </div>
      <div className="lb-bar">
        <span>{n + 1} / {items.length}</span>
        {cur && (cur.label || cur.price) ? <b>{cur.label}{cur.label && cur.price ? " · " : ""}{cur.price ? naira(cur.price) : ""}</b> : null}
      </div>
    </div>
  );
}
