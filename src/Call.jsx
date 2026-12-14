import { useEffect, useRef, useState } from "react";
import { addDoc, collection, doc, onSnapshot, query, serverTimestamp, setDoc, updateDoc, where } from "firebase/firestore";
import { db } from "./firebase.js";
import { api } from "./api.js";

const mmss = (s) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
const DONE = ["ended", "declined", "missed"];

// Writes the call into the chat. The message id is the call id, so it is saved only once.
async function saveCallToChat(user, peer, callId, status, secs) {
  const id = [user.uid, peer.uid].sort().join("_");
  const chat = doc(db, "chats", id);
  const text = status === "answered" ? "📞 Voice call" : status === "declined" ? "📞 Declined call" : "📞 Missed voice call";
  try {
    await setDoc(chat, { members: [user.uid, peer.uid].sort(), names: { [user.uid]: user.displayName || "Member", [peer.uid]: peer.name || "Member" } }, { merge: true });
    await setDoc(doc(db, "chats", id, "messages", callId), { from: user.uid, kind: "text", text, call: { status, secs }, createdAt: serverTimestamp() });
    await updateDoc(chat, { lastText: text, lastFrom: user.uid, lastAt: serverTimestamp(), ["reads." + user.uid]: serverTimestamp() });
  } catch (e) { console.warn("Call not saved to chat", e); }
}

const Round = ({ icon, label, bg = "#000", onClick }) => (
  <button type="button" onClick={onClick} style={{ background: "none", border: 0, color: "#fff", display: "grid", justifyItems: "center", gap: 8, fontSize: 14 }}>
    <span style={{ width: 66, height: 66, borderRadius: "50%", background: bg, display: "grid", placeItems: "center", fontSize: 26 }}>{icon}</span>{label}
  </button>
);
function CallScreen({ name, status, onMinimize, children }) {
  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 120, background: "#0b0b0c", color: "#fff", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "space-between", padding: "calc(env(safe-area-inset-top, 0px) + 16px) 16px calc(env(safe-area-inset-bottom, 0px) + 16px)" }}>
      <div style={{ textAlign: "center", width: "100%", position: "relative" }}>
        <button type="button" onClick={onMinimize} aria-label="Minimize" style={{ position: "absolute", left: 0, top: 0, width: 44, height: 44, borderRadius: "50%", border: 0, background: "#222", color: "#fff", fontSize: 20 }}>⌄</button>
        <h2 style={{ padding: "0 52px" }}>{name}</h2><p style={{ opacity: 0.6 }}>{status}</p>
      </div>
      <div style={{ width: 180, height: 180, borderRadius: "50%", background: "#2c2c30", display: "grid", placeItems: "center", fontSize: 72 }}>{(name || "?")[0].toUpperCase()}</div>
      <div style={{ width: "100%", maxWidth: 420, background: "#222", borderRadius: 32, padding: "22px 8px", display: "flex", justifyContent: "space-around" }}>{children}</div>
    </div>
  );
}

export default function CallLayer({ user, request, onRequestDone, onChat }) {
  const [incoming, setIncoming] = useState(null);
  const [call, setCall] = useState(null); // { id, name, status }
  const [muted, setMuted] = useState(false); const [secs, setSecs] = useState(0); const [note, setNote] = useState("");
  const pc = useRef(null), mic = useRef(null), audio = useRef(null), subs = useRef([]), timers = useRef([]);
  const pendingIce = useRef([]), statusRef = useRef("");
  const [mini, setMini] = useState(false);
  const log = useRef(null); // the outgoing call still to be saved in the chat
  const finishLog = (status) => {
    const l = log.current; if (!l) return;
    log.current = null;
    const result = l.at ? "answered" : status === "declined" ? "declined" : "missed";
    saveCallToChat(user, l.peer, l.id, result, l.at ? Math.round((Date.now() - l.at) / 1000) : 0);
  };

  const teardown = () => {
    subs.current.forEach((u) => u()); subs.current = [];
    timers.current.forEach(clearTimeout); timers.current = [];
    if (pc.current) { pc.current.close(); pc.current = null; }
    mic.current?.getTracks().forEach((t) => t.stop()); mic.current = null;
    if (audio.current) audio.current.srcObject = null;
    pendingIce.current = []; statusRef.current = "";
    setCall(null); setSecs(0); setMuted(false); setMini(false);
  };
  useEffect(() => teardown, []);

  const addIce = (c) => {
    const p = pc.current; if (!p) return;
    if (p.remoteDescription) p.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
    else pendingIce.current.push(c);
  };
  const flushIce = () => { const q = pendingIce.current; pendingIce.current = []; q.forEach(addIce); };

  const openPeer = async () => {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    mic.current = stream;
    const cfg = await api("push", { action: "ice" }).catch(() => ({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }] }));
    const p = new RTCPeerConnection({ iceServers: cfg.iceServers });
    pc.current = p;
    stream.getTracks().forEach((t) => p.addTrack(t, stream));
    p.ontrack = (e) => { if (audio.current) { audio.current.srcObject = e.streams[0]; audio.current.play?.().catch(() => {}); } };
    p.onconnectionstatechange = () => { if (p.connectionState === "failed") setNote("The connection failed. Poor network, or a firewall is blocking calls."); };
    return p;
  };

  // ---- Caller ----
  const startOutgoing = async (peer) => {
    setNote("");
    const callRef = doc(collection(db, "calls"));
    let p;
    try { p = await openPeer(); } catch { teardown(); setNote("Allow the microphone to make calls."); return; }
    const queue = []; let live = false;
    const sendCand = (c) => addDoc(collection(callRef, "callerCandidates"), c).catch(() => {});
    p.onicecandidate = (e) => { if (!e.candidate) return; const c = e.candidate.toJSON(); live ? sendCand(c) : queue.push(c); };
    const offer = await p.createOffer(); await p.setLocalDescription(offer);
    try {
      await setDoc(callRef, {
        callerId: user.uid, calleeId: peer.uid, callerName: user.displayName || "Member", calleeName: peer.name || "Member",
        status: "ringing", offer: { type: offer.type, sdp: offer.sdp }, createdAt: serverTimestamp(),
      });
    } catch { teardown(); setNote("Could not place the call. This person may have blocked you."); return; }
    live = true; queue.forEach(sendCand);
    statusRef.current = "ringing";
    log.current = { id: callRef.id, peer, at: null };
    api("push", { action: "call", callId: callRef.id }).catch(() => {});
    setCall({ id: callRef.id, uid: peer.uid, name: peer.name, status: "ringing" });

    let answered = false;
    subs.current.push(onSnapshot(callRef, async (s) => {
      const d = s.data(); if (!d) return;
      statusRef.current = d.status;
      if (d.answer && !answered && pc.current) {
        answered = true;
        await pc.current.setRemoteDescription(new RTCSessionDescription(d.answer)); flushIce();
      }
      if (d.status === "active" && log.current && !log.current.at) log.current.at = Date.now();
      if (d.status === "active") setCall((c) => c && { ...c, status: "active" });
      if (DONE.includes(d.status)) {
        finishLog(d.status);
        setNote(d.status === "declined" ? `${peer.name} declined the call.` : d.status === "missed" ? `${peer.name} didn’t answer.` : "");
        teardown();
      }
    }));
    subs.current.push(onSnapshot(collection(callRef, "calleeCandidates"), (s) => s.docChanges().forEach((ch) => ch.type === "added" && addIce(ch.doc.data()))));
    timers.current.push(setTimeout(() => { if (statusRef.current === "ringing") updateDoc(callRef, { status: "missed" }).catch(() => {}); }, 45000));
  };

  // ---- Callee ----
  const accept = async () => {
    const c = incoming; setIncoming(null); setNote("");
    const callRef = doc(db, "calls", c.id);
    let p;
    try { p = await openPeer(); } catch { teardown(); updateDoc(callRef, { status: "declined" }).catch(() => {}); setNote("Allow the microphone to answer calls."); return; }
    p.onicecandidate = (e) => e.candidate && addDoc(collection(callRef, "calleeCandidates"), e.candidate.toJSON()).catch(() => {});
    await p.setRemoteDescription(new RTCSessionDescription(c.offer));
    const answer = await p.createAnswer(); await p.setLocalDescription(answer);
    await updateDoc(callRef, { answer: { type: answer.type, sdp: answer.sdp }, status: "active" });
    setCall({ id: c.id, uid: c.callerId, name: c.callerName, status: "active" });
    subs.current.push(onSnapshot(callRef, (s) => { const d = s.data(); if (d && DONE.includes(d.status)) teardown(); }));
    subs.current.push(onSnapshot(collection(callRef, "callerCandidates"), (s) => s.docChanges().forEach((ch) => ch.type === "added" && addIce(ch.doc.data()))));
  };
  const decline = () => { if (incoming) updateDoc(doc(db, "calls", incoming.id), { status: "declined" }).catch(() => {}); setIncoming(null); };
  const hangup = () => { finishLog("ended"); if (call) updateDoc(doc(db, "calls", call.id), { status: call.status === "ringing" ? "missed" : "ended", endedAt: serverTimestamp() }).catch(() => {}); teardown(); };
  const toggleMute = () => { mic.current?.getAudioTracks().forEach((t) => (t.enabled = muted)); setMuted(!muted); };

  // Someone is calling me
  useEffect(() => {
    if (!user) return;
    return onSnapshot(query(collection(db, "calls"), where("calleeId", "==", user.uid), where("status", "==", "ringing")),
      (s) => {
        const fresh = s.docs.map((x) => ({ id: x.id, ...x.data({ serverTimestamps: "estimate" }) }))
          .filter((c) => Date.now() - (c.createdAt?.toMillis?.() ?? Date.now()) < 60000);
        setIncoming(fresh[0] || null);
        if (!fresh[0] && !pc.current) setMini(false);
      }, () => {});
  }, [user]);

  // Ring while the incoming screen is showing
  useEffect(() => {
    if (!incoming) return;
    let ctx; try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch {}
    const beep = () => {
      if (!ctx) return;
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = 440; g.gain.value = 0.08; o.connect(g); g.connect(ctx.destination);
      o.start(); setTimeout(() => { try { o.stop(); } catch {} }, 700);
    };
    beep(); navigator.vibrate?.([400, 200, 400]);
    const t = setInterval(beep, 2000);
    return () => { clearInterval(t); ctx?.close?.(); };
  }, [incoming?.id]);

  useEffect(() => {
    if (request && user) {
      if (call || incoming) setNote("You are already in a call.");
      else startOutgoing(request);
      onRequestDone();
    }
  }, [request]);

  useEffect(() => {
    if (call?.status !== "active") return;
    const t = setInterval(() => setSecs((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [call?.status]);

  return (<>
    <audio ref={audio} autoPlay playsInline />
    {note && !call && !incoming && <div className="callnote" onClick={() => setNote("")}>{note}</div>}
    {mini && (call || incoming) && (
      <div style={{ position: "fixed", zIndex: 200, left: 8, right: 8, top: "calc(env(safe-area-inset-top, 0px) + 72px)", display: "flex", gap: 8, alignItems: "center", background: "#111", color: "#fff", borderRadius: 16, padding: "10px 12px" }}>
        <b style={{ flex: 1 }} onClick={() => setMini(false)}>📞 {call ? `${call.name} · ${call.status === "active" ? mmss(secs) : "Calling…"}` : `${incoming.callerName} is calling…`}</b>
        {call ? <button className="adminbtn" style={{ background: "#d33", margin: 0 }} onClick={hangup}>End</button> : <>
          <button className="adminbtn" style={{ background: "#d33", margin: 0 }} onClick={decline}>Decline</button>
          <button className="adminbtn" style={{ background: "#1a9d55", margin: 0 }} onClick={accept}>Accept</button>
        </>}
      </div>
    )}
    {incoming && !call && !mini && (
      <CallScreen name={incoming.callerName} status="Incoming voice call…" onMinimize={() => setMini(true)}>
        <Round icon="✕" label="Decline" bg="#c42b3a" onClick={decline} />
        <Round icon="💬" label="Message" onClick={() => { setMini(true); onChat(incoming.callerId, incoming.callerName); }} />
        <Round icon="📞" label="Accept" bg="#1a9d55" onClick={accept} />
      </CallScreen>
    )}
    {call && !mini && (
      <CallScreen name={call.name} status={note || (call.status === "active" ? mmss(secs) : "Calling…")} onMinimize={() => setMini(true)}>
        <Round icon={muted ? "🔇" : "🎙️"} label={muted ? "Unmute" : "Mute"} bg={muted ? "#666" : "#000"} onClick={toggleMute} />
        <Round icon="✕" label="End" bg="#c42b3a" onClick={hangup} />
        <Round icon="💬" label="Message" onClick={() => { setMini(true); onChat(call.uid, call.name); }} />
      </CallScreen>
    )}
  </>);
}
