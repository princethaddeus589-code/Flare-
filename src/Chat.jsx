import { useEffect, useRef, useState } from "react";
import { addDoc, collection, doc, getDocs, limit, onSnapshot, orderBy, query, serverTimestamp, setDoc, updateDoc, where } from "firebase/firestore";
import { db } from "./firebase.js";
import { Btn } from "./ui.jsx";

const secs = (t) => (t && t.seconds ? t.seconds : 0);
export const chatId = (a, b) => [a, b].sort().join("_");
export const isUnread = (c, uid) => !!uid && !!c.lastFrom && c.lastFrom !== uid && secs(c.lastAt) > secs(c.reads?.[uid]);

// Every word of a name, cut into prefixes, so "than" finds "Prince Thaddeus"
export const keysOf = (name) => {
  const out = new Set();
  name.toLowerCase().split(/\s+/).filter(Boolean).forEach((w) => { for (let n = 2; n <= Math.min(w.length, 12); n++) out.add(w.slice(0, n)); });
  return [...out];
};

const hue = (s = "") => [...s].reduce((a, c) => a + c.charCodeAt(0), 0) % 360;
const stamp = (t) => {
  const s = secs(t); if (!s) return "";
  const d = new Date(s * 1000);
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString([], { day: "numeric", month: "short" });
};
const Avatar = ({ name, size = 46 }) => (
  <span className="av2" style={{ width: size, height: size, background: `hsl(${hue(name)} 70% 88%)`, color: `hsl(${hue(name)} 60% 30%)`, fontSize: size * 0.4 }}>
    {(name || "?")[0].toUpperCase()}
  </span>
);

function Thread({ user, peer, chats, onBack }) {
  const id = chatId(user.uid, peer.uid);
  const ref = doc(db, "chats", id);
  const chat = chats.find((c) => c.id === id);
  const exists = !!chat;
  const [msgs, setMsgs] = useState([]); const [text, setText] = useState("");
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const end = useRef();

  useEffect(() => {
    const prev = document.body.style.overflow; document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, []);
  // Only listen once the chat exists (the rules check membership on the chat document)
  useEffect(() => {
    if (!exists) return;
    return onSnapshot(query(collection(db, "chats", id, "messages"), orderBy("createdAt", "desc"), limit(100)),
      (s) => setMsgs(s.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: "estimate" }) })).reverse()), () => {});
  }, [id, exists]);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [msgs.length]);
  useEffect(() => {
    if (chat && isUnread(chat, user.uid)) updateDoc(ref, { ["reads." + user.uid]: serverTimestamp() }).catch(() => {});
  }, [chat?.lastAt?.seconds, exists]);

  const send = async (e) => {
    e.preventDefault();
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true); setErr(""); setText("");
    try {
      if (!exists) {
        await setDoc(ref, {
          members: [user.uid, peer.uid].sort(),
          names: { [user.uid]: user.displayName || "Member", [peer.uid]: peer.name || "Member" },
          lastText: "", lastFrom: "", lastAt: serverTimestamp(), reads: {},
        }, { merge: true });
      }
      await addDoc(collection(ref, "messages"), { from: user.uid, text: t, createdAt: serverTimestamp() });
      await updateDoc(ref, { lastText: t.slice(0, 120), lastFrom: user.uid, lastAt: serverTimestamp(), ["reads." + user.uid]: serverTimestamp() });
    } catch { setErr("Message not sent. Check your connection and try again."); setText(t); }
    setBusy(false);
  };

  return (
    <div className="th">
      <header className="th-top">
        <button onClick={onBack} aria-label="Back">‹</button>
        <Avatar name={peer.name} size={38} /><b>{peer.name}</b>
      </header>
      <div className="th-body">
        {msgs.length === 0 && <p className="th-empty">Say hello to {peer.name}. Keep payments inside Flare and never send money outside the app.</p>}
        {msgs.map((m) => (
          <div key={m.id} className={`bub ${m.from === user.uid ? "me" : "them"}`}><p>{m.text}</p><small>{stamp(m.createdAt)}</small></div>
        ))}
        <div ref={end} />
      </div>
      {err && <p className="msg err th-err">{err}</p>}
      <form className="th-bar" onSubmit={send}>
        <input placeholder="Message…" value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} enterKeyHint="send" />
        <button disabled={!text.trim() || busy} aria-label="Send">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
        </button>
      </form>
    </div>
  );
}

export default function Chat({ user, chats, openWith, onOpened, openAuth }) {
  const [peer, setPeer] = useState(null); const [q, setQ] = useState("");
  const [res, setRes] = useState([]); const [searching, setSearching] = useState(false);

  useEffect(() => { if (openWith) { setPeer(openWith); onOpened(); } }, [openWith]);
  useEffect(() => {
    const s = q.trim().toLowerCase(); const first = s.split(/\s+/)[0];
    if (!user || s.length < 2 || first.length < 2) { setRes([]); setSearching(false); return; }
    setSearching(true);
    const t = setTimeout(async () => {
      try {
        const snap = await getDocs(query(collection(db, "profiles"), where("nameKeys", "array-contains", first.slice(0, 12)), limit(30)));
        setRes(snap.docs.map((d) => ({ uid: d.id, ...d.data() })).filter((p) => p.uid !== user.uid && (p.nameLower || "").includes(s)));
      } catch { setRes([]); }
      setSearching(false);
    }, 300);
    return () => clearTimeout(t);
  }, [q, user]);

  if (!user) return <div className="gate"><h2>Messages</h2><p>Sign in to chat with sellers and customers.</p><Btn onClick={openAuth}>Sign in</Btn></div>;

  const convos = chats.filter((c) => c.lastFrom).sort((a, b) => secs(b.lastAt) - secs(a.lastAt));
  const searchingNow = q.trim().length >= 2;

  return (<>
    <div className="greet"><div><small>Chat</small><h2>Messages</h2></div></div>
    <label className="searchbtn field">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
      <input placeholder="Search people by name" value={q} onChange={(e) => setQ(e.target.value)} />
    </label>

    {searchingNow ? (
      <div className="cl">
        {searching && <p className="rv-note">Searching…</p>}
        {!searching && res.length === 0 && <p className="rv-note">No one found. People appear after they have opened the app.</p>}
        {res.map((p) => (
          <button className="cl-row" key={p.uid} onClick={() => { setPeer({ uid: p.uid, name: p.name }); setQ(""); }}>
            <Avatar name={p.name} /><div className="cl-mid"><b>{p.name}</b><small>Tap to message</small></div><span />
          </button>
        ))}
      </div>
    ) : convos.length === 0 ? (
      <div className="empty"><p>No conversations yet. Search for someone above, or tap Message on a listing.</p></div>
    ) : (
      <div className="cl">
        {convos.map((c) => {
          const other = c.members.find((m) => m !== user.uid);
          const name = c.names?.[other] || "Member";
          const fresh = isUnread(c, user.uid);
          return (
            <button className={`cl-row ${fresh ? "new" : ""}`} key={c.id} onClick={() => setPeer({ uid: other, name })}>
              <Avatar name={name} />
              <div className="cl-mid"><b>{name}</b><small>{c.lastFrom === user.uid ? "You: " : ""}{c.lastText}</small></div>
              <div className="cl-meta"><span>{stamp(c.lastAt)}</span>{fresh && <i className="cl-dot" />}</div>
            </button>
          );
        })}
      </div>
    )}

    {peer && <Thread user={user} peer={peer} chats={chats} onBack={() => setPeer(null)} />}
  </>);
}
