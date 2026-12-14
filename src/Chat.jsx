import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { addDoc, collection, deleteDoc, doc, getDocs, limit, onSnapshot, orderBy, query, serverTimestamp, setDoc, updateDoc, where } from "firebase/firestore";
import { db } from "./firebase.js";
import { api } from "./api.js";
import { Btn } from "./ui.jsx";
import { Lightbox } from "./media.jsx";
import { enablePush, pushState } from "./push.js";
import { MAX, fmtSize, kindOf, shrinkImage, startRecorder, uploadChatFile } from "./chatfiles.js";

const secs = (t) => (t && t.seconds ? t.seconds : 0);
export const chatId = (a, b) => [a, b].sort().join("_");
export const isUnread = (c, uid) => !!uid && !!c.lastFrom && c.lastFrom !== uid && secs(c.lastAt) > secs(c.reads?.[uid]);
export const keysOf = (name) => {
  const out = new Set();
  name.toLowerCase().split(/\s+/).filter(Boolean).forEach((w) => { for (let n = 2; n <= Math.min(w.length, 12); n++) out.add(w.slice(0, n)); });
  return [...out];
};

const hue = (s = "") => [...s].reduce((a, c) => a + c.charCodeAt(0), 0) % 360;
const mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
const stamp = (t) => {
  const s = secs(t); if (!s) return "";
  const d = new Date(s * 1000);
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString([], { day: "numeric", month: "short" });
};
const previewOf = (p) => (p.kind === "image" ? "📷 Photo" : p.kind === "video" ? "🎬 Video" : p.kind === "audio" ? "🎤 Voice note" : p.kind === "file" ? "📎 " + (p.name || "File") : (p.text || "").slice(0, 120));
const REASONS = ["Spam", "Scam or fraud", "Harassment or abuse", "Inappropriate content", "Other"];

const sv = { width: 22, height: 22, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" };
const Ico = {
  attach: <svg {...sv}><path d="m21 11-8.5 8.5a5 5 0 0 1-7-7L14 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L15 7" /></svg>,
  mic: <svg {...sv}><path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>,
  send: <svg {...sv} width="20" height="20" strokeWidth="2.4"><path d="M5 12h14M13 6l6 6-6 6" /></svg>,
  phone: <svg {...sv}><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z" /></svg>,
  trash: <svg {...sv}><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" /></svg>,
  dots: <svg {...sv}><circle cx="5" cy="12" r="1.2" /><circle cx="12" cy="12" r="1.2" /><circle cx="19" cy="12" r="1.2" /></svg>,
};

const Avatar = ({ name, size = 46 }) => (
  <span className="av2" style={{ width: size, height: size, background: `hsl(${hue(name)} 70% 88%)`, color: `hsl(${hue(name)} 60% 30%)`, fontSize: size * 0.4 }}>
    {(name || "?")[0].toUpperCase()}
  </span>
);

function Body({ m, mine, onView }) {
  if (m.call) {
    const { status, secs: n } = m.call;
    const label = status === "answered" ? `Voice call · ${mmss(n || 0)}` : mine ? (status === "declined" ? "Call declined" : "No answer") : "Missed voice call";
    return <p style={status !== "answered" && !mine ? { color: "#d33", fontWeight: 600 } : undefined}>📞 {label}</p>;
  }
  if (m.kind === "image") return <img className="m-img" src={m.url} alt="" onClick={() => onView([{ url: m.url, type: "image" }])} />;
  if (m.kind === "video") return <video className="m-vid" src={m.url} controls playsInline preload="metadata" />;
  if (m.kind === "audio") return <audio className="m-aud" src={m.url} controls preload="metadata" />;
  if (m.kind === "file") return (
    <a className="m-file" href={m.url} target="_blank" rel="noopener noreferrer">
      <span>📎</span><div><b>{m.name || "File"}</b><small>{fmtSize(m.size || 0)}</small></div>
    </a>
  );
  return <p>{m.text}</p>;
}

function Report({ user, peer, id, msgs, iBlocked, onClose }) {
  const [reason, setReason] = useState(REASONS[0]); const [details, setDetails] = useState("");
  const [alsoBlock, setAlsoBlock] = useState(!iBlocked); const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(""); const [done, setDone] = useState(false);
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErr("");
    try {
      await addDoc(collection(db, "reports"), {
        reporter: user.uid, reporterName: user.displayName || "Member", reportedUid: peer.uid, reportedName: peer.name || "Member",
        chatId: id, reason, details: details.trim().slice(0, 500), status: "open", createdAt: serverTimestamp(),
        evidence: msgs.slice(-10).map((m) => ({ from: m.from, kind: m.kind || "text", text: (m.text || "").slice(0, 300), url: m.url || "" })),
      });
      if (alsoBlock) await setDoc(doc(db, "blocks", `${user.uid}_${peer.uid}`), { blocker: user.uid, blocked: peer.uid, at: serverTimestamp() });
      setDone(true);
    } catch { setErr("Could not send the report. Try again."); }
    setBusy(false);
  };
  return (
    <div className="scrim" style={{ zIndex: 90 }} onClick={onClose}>
      <form className="sheet" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        {done ? (<>
          <h2>Report sent</h2>
          <p className="rv-note" style={{ textAlign: "center" }}>Thank you. Our team will review it.</p>
          <Btn type="button" className="block" onClick={onClose}>Done</Btn>
        </>) : (<>
          <h2>Report {peer.name}</h2>
          <select value={reason} onChange={(e) => setReason(e.target.value)}>{REASONS.map((r) => <option key={r}>{r}</option>)}</select>
          <textarea rows={3} maxLength={500} placeholder="What happened? (optional)" value={details} onChange={(e) => setDetails(e.target.value)} />
          <label className="chk"><input type="checkbox" checked={alsoBlock} onChange={(e) => setAlsoBlock(e.target.checked)} /> Also block {peer.name}</label>
          <p className="rv-note">The last 10 messages of this chat are sent with your report so our team can review them.</p>
          {err && <p className="msg err">{err}</p>}
          <Btn type="submit" className="block" disabled={busy}>{busy ? "Sending…" : "Send report"}</Btn>
        </>)}
      </form>
    </div>
  );
}

function Thread({ user, peer, chats, blocked, onBack, onCall }) {
  const id = chatId(user.uid, peer.uid);
  const ref = doc(db, "chats", id);
  const chat = chats.find((c) => c.id === id);
  const exists = !!chat;
  const iBlocked = blocked.has(peer.uid);
  const [msgs, setMsgs] = useState([]); const [text, setText] = useState("");
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const [up, setUp] = useState(null); const [rec, setRec] = useState(null);
  const [menu, setMenu] = useState(false); const [report, setReport] = useState(false); const [view, setView] = useState(null);
  const end = useRef(); const file = useRef(); const recRef = useRef(null);
  recRef.current = rec;

  useEffect(() => {
    const prev = document.body.style.overflow; document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; recRef.current?.r.cancel(); };
  }, []);
  useEffect(() => {
    if (!exists) return;
    return onSnapshot(query(collection(db, "chats", id, "messages"), orderBy("createdAt", "desc"), limit(100)),
      (s) => setMsgs(s.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: "estimate" }) })).reverse()), () => {});
  }, [id, exists]);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [msgs.length]);
  useEffect(() => {
    if (chat && isUnread(chat, user.uid)) updateDoc(ref, { ["reads." + user.uid]: serverTimestamp() }).catch(() => {});
  }, [chat?.lastAt?.seconds, exists]);
  useEffect(() => {
    if (!rec) return;
    const t = setInterval(() => setRec((x) => x && { ...x, secs: x.secs + 1 }), 1000);
    return () => clearInterval(t);
  }, [!!rec]);

  const post = async (payload) => {
    if (!exists) {
      await setDoc(ref, { members: [user.uid, peer.uid].sort(), names: { [user.uid]: user.displayName || "Member", [peer.uid]: peer.name || "Member" }, reads: {} }, { merge: true });
    }
    await addDoc(collection(ref, "messages"), { from: user.uid, text: "", createdAt: serverTimestamp(), ...payload });
    await updateDoc(ref, { lastText: previewOf(payload), lastFrom: user.uid, lastAt: serverTimestamp(), ["reads." + user.uid]: serverTimestamp() });
    api("push", { action: "message", chatId: id }).catch(() => {});
  };

  const sendText = async (e) => {
    e.preventDefault();
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true); setErr(""); setText("");
    try { await post({ kind: "text", text: t }); }
    catch { setErr("Message not sent. You may be offline, or this person may have blocked you."); setText(t); }
    setBusy(false);
  };

  const sendFile = async (f, extra = {}) => {
    setBusy(true); setErr("");
    const quiet = ["image", "audio"].includes(extra.kind || kindOf(f)); // no progress bar for photos and voice notes
    if (!quiet) setUp({ name: f.name, pct: 0 });
    try {
      if (f.size > MAX) throw new Error("Files must be under 50 MB.");
      const kind = extra.kind || kindOf(f);
      const out = kind === "image" ? await shrinkImage(f) : f;
      const url = await uploadChatFile(out, (pct) => !quiet && setUp({ name: f.name, pct }));
      await post({ kind, url, name: (f.name || "file").slice(0, 80), size: out.size, mime: out.type || "", ...(extra.duration ? { duration: extra.duration } : {}) });
    } catch (x) { setErr(x.message || "Could not send the file."); }
    setUp(null); setBusy(false);
  };
  const pickFiles = async (e) => { const files = [...e.target.files]; e.target.value = ""; for (const f of files) await sendFile(f); };

  const startVoice = async () => {
    setErr("");
    try { const r = await startRecorder(); setRec({ r, secs: 0 }); }
    catch { setErr("Allow the microphone to record voice notes."); }
  };
  const stopVoice = async (send) => {
    const cur = rec; setRec(null);
    if (!send) return cur.r.cancel();
    const { file: f, seconds } = await cur.r.stop();
    if (seconds < 1) return;
    await sendFile(f, { kind: "audio", duration: seconds });
  };

  const toggleBlock = async () => {
    setMenu(false);
    const bref = doc(db, "blocks", `${user.uid}_${peer.uid}`);
    if (iBlocked) await deleteDoc(bref).catch(() => {});
    else if (confirm(`Block ${peer.name}? They won’t be able to message or call you.`)) await setDoc(bref, { blocker: user.uid, blocked: peer.uid, at: serverTimestamp() }).catch(() => {});
  };

  return (
    <div className="th">
      <header className="th-top">
        <button onClick={onBack} aria-label="Back">‹</button>
        <Avatar name={peer.name} size={38} /><b>{peer.name}</b>
        <span className="grow" />
        {!iBlocked && <button className="ic" onClick={() => onCall(peer)} aria-label="Voice call">{Ico.phone}</button>}
        <button className="ic" onClick={() => setMenu((m) => !m)} aria-label="More">{Ico.dots}</button>
        {menu && (
          <div className="th-menu">
            <button onClick={toggleBlock}>{iBlocked ? "Unblock" : "Block"} {peer.name}</button>
            <button onClick={() => { setMenu(false); setReport(true); }}>Report</button>
          </div>
        )}
      </header>

      <div className="th-body" onClick={() => setMenu(false)}>
        {msgs.length === 0 && <p className="th-empty">Say hello to {peer.name}. Keep payments inside Flare and never send money outside the app.</p>}
        {msgs.map((m) => (
          <div key={m.id} className={`bub ${m.from === user.uid ? "me" : "them"}`}><Body m={m} mine={m.from === user.uid} onView={setView} /><small>{stamp(m.createdAt)}</small></div>
        ))}
        <div ref={end} />
      </div>

      {up && <div className="th-up">Sending {up.name}… {up.pct}%</div>}
      {err && <p className="msg err th-err">{err}</p>}

      {iBlocked ? (
        <div className="th-block"><span>You blocked {peer.name}.</span><button onClick={toggleBlock}>Unblock</button></div>
      ) : rec ? (
        <div className="th-bar rec">
          <button type="button" className="rb" onClick={() => stopVoice(false)} aria-label="Cancel recording">{Ico.trash}</button>
          <span className="rdot" /><b>{mmss(rec.secs)}</b><span className="grow" />
          <button type="button" onClick={() => stopVoice(true)} aria-label="Send voice note">{Ico.send}</button>
        </div>
      ) : (
        <form className="th-bar" onSubmit={sendText}>
          <button type="button" className="rb" onClick={() => file.current.click()} aria-label="Attach">{Ico.attach}</button>
          <input placeholder="Message…" value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} enterKeyHint="send" />
          {text.trim()
            ? <button disabled={busy} aria-label="Send">{Ico.send}</button>
            : <button type="button" onClick={startVoice} disabled={busy} aria-label="Record voice note">{Ico.mic}</button>}
        </form>
      )}
      <input ref={file} type="file" hidden multiple accept="image/*,video/*,audio/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.zip" onChange={pickFiles} />

      {report && <Report user={user} peer={peer} id={id} msgs={msgs} iBlocked={iBlocked} onClose={() => setReport(false)} />}
      {view && createPortal(<Lightbox items={view} start={0} onClose={() => setView(null)} />, document.body)}
    </div>
  );
}

export default function Chat({ user, chats, blocked, openWith, onOpened, onCall, openAuth }) {
  const [peer, setPeer] = useState(null); const [q, setQ] = useState("");
  const [res, setRes] = useState([]); const [searching, setSearching] = useState(false);
  const [ps, setPs] = useState(""); const [pushMsg, setPushMsg] = useState("");

  useEffect(() => { pushState().then(setPs).catch(() => setPs("unsupported")); }, []);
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

  const turnOn = async () => {
    setPushMsg("");
    try { await enablePush(); setPs("granted"); } catch (x) { setPushMsg(x.message); pushState().then(setPs); }
  };

  if (!user) return <div className="gate"><h2>Messages</h2><p>Sign in to chat with sellers and customers.</p><Btn onClick={openAuth}>Sign in</Btn></div>;

  const other = (c) => c.members.find((m) => m !== user.uid);
  const convos = chats.filter((c) => c.lastFrom && !blocked.has(other(c))).sort((a, b) => secs(b.lastAt) - secs(a.lastAt));
  const searchingNow = q.trim().length >= 2;

  return (<>
    <div className="greet"><div><small>Chat</small><h2>Messages</h2></div></div>

    {ps === "default" && <div className="banner"><span>Get notified about new messages and calls, even when Flare is closed.</span><button onClick={turnOn}>Turn on</button></div>}
    {ps === "needs-install" && <div className="banner"><span>On iPhone: tap Share, then Add to Home Screen. Open Flare from your home screen and turn on notifications here.</span></div>}
    {ps === "denied" && <div className="banner"><span>Notifications are blocked. Allow them for Flare in your phone settings.</span></div>}
    {pushMsg && <p className="msg err">{pushMsg}</p>}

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
            <Avatar name={p.name} /><div className="cl-mid"><b>{p.name}</b><small>{blocked.has(p.uid) ? "Blocked" : "Tap to message"}</small></div><span />
          </button>
        ))}
      </div>
    ) : convos.length === 0 ? (
      <div className="empty"><p>No conversations yet. Search for someone above, or tap Message on a listing.</p></div>
    ) : (
      <div className="cl">
        {convos.map((c) => {
          const o = other(c); const name = c.names?.[o] || "Member"; const fresh = isUnread(c, user.uid);
          return (
            <button className={`cl-row ${fresh ? "new" : ""}`} key={c.id} onClick={() => setPeer({ uid: o, name })}>
              <Avatar name={name} />
              <div className="cl-mid"><b>{name}</b><small>{c.lastFrom === user.uid ? "You: " : ""}{c.lastText}</small></div>
              <div className="cl-meta"><span>{stamp(c.lastAt)}</span>{fresh && <i className="cl-dot" />}</div>
            </button>
          );
        })}
      </div>
    )}

    {peer && <Thread user={user} peer={peer} chats={chats} blocked={blocked} onBack={() => setPeer(null)} onCall={onCall} />}
  </>);
}
