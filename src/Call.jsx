import { useEffect, useRef, useState } from "react";
import { addDoc, collection, doc, onSnapshot, query, serverTimestamp, setDoc, updateDoc, where } from "firebase/firestore";
import { db } from "./firebase.js";
import { api } from "./api.js";

const mmss = (s) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
const DONE = ["ended", "declined", "missed"];

export default function CallLayer({ user, request, onRequestDone }) {
  const [incoming, setIncoming] = useState(null);
  const [call, setCall] = useState(null); // { id, name, status }
  const [muted, setMuted] = useState(false); const [secs, setSecs] = useState(0); const [note, setNote] = useState("");
  const pc = useRef(null), mic = useRef(null), audio = useRef(null), subs = useRef([]), timers = useRef([]);
  const pendingIce = useRef([]), statusRef = useRef("");

  const teardown = () => {
    subs.current.forEach((u) => u()); subs.current = [];
    timers.current.forEach(clearTimeout); timers.current = [];
    if (pc.current) { pc.current.close(); pc.current = null; }
    mic.current?.getTracks().forEach((t) => t.stop()); mic.current = null;
    if (audio.current) audio.current.srcObject = null;
    pendingIce.current = []; statusRef.current = "";
    setCall(null); setSecs(0); setMuted(false);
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
    api("push", { action: "call", callId: callRef.id }).catch(() => {});
    setCall({ id: callRef.id, name: peer.name, status: "ringing" });

    let answered = false;
    subs.current.push(onSnapshot(callRef, async (s) => {
      const d = s.data(); if (!d) return;
      statusRef.current = d.status;
      if (d.answer && !answered && pc.current) {
        answered = true;
        await pc.current.setRemoteDescription(new RTCSessionDescription(d.answer)); flushIce();
      }
      if (d.status === "active") setCall((c) => c && { ...c, status: "active" });
      if (DONE.includes(d.status)) {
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
    setCall({ id: c.id, name: c.callerName, status: "active" });
    subs.current.push(onSnapshot(callRef, (s) => { const d = s.data(); if (d && DONE.includes(d.status)) teardown(); }));
    subs.current.push(onSnapshot(collection(callRef, "callerCandidates"), (s) => s.docChanges().forEach((ch) => ch.type === "added" && addIce(ch.doc.data()))));
  };
  const decline = () => { if (incoming) updateDoc(doc(db, "calls", incoming.id), { status: "declined" }).catch(() => {}); setIncoming(null); };
  const hangup = () => { if (call) updateDoc(doc(db, "calls", call.id), { status: "ended", endedAt: serverTimestamp() }).catch(() => {}); teardown(); };
  const toggleMute = () => { mic.current?.getAudioTracks().forEach((t) => (t.enabled = muted)); setMuted(!muted); };

  // Someone is calling me
  useEffect(() => {
    if (!user) return;
    return onSnapshot(query(collection(db, "calls"), where("calleeId", "==", user.uid), where("status", "==", "ringing")),
      (s) => {
        const fresh = s.docs.map((x) => ({ id: x.id, ...x.data({ serverTimestamps: "estimate" }) }))
          .filter((c) => Date.now() - (c.createdAt?.toMillis?.() ?? Date.now()) < 60000);
        setIncoming(fresh[0] || null);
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
    {incoming && !call && (
      <div className="callui">
        <div className="big">{(incoming.callerName || "?")[0].toUpperCase()}</div>
        <h2>{incoming.callerName}</h2><p>Incoming voice call…</p>
        <div className="callbtns">
          <button className="cb red" onClick={decline}>Decline</button>
          <button className="cb green" onClick={accept}>Accept</button>
        </div>
      </div>
    )}
    {call && (
      <div className="callui">
        <div className="big">{(call.name || "?")[0].toUpperCase()}</div>
        <h2>{call.name}</h2>
        <p>{call.status === "active" ? mmss(secs) : "Calling…"}</p>
        {note && <p>{note}</p>}
        <div className="callbtns">
          <button className="cb" onClick={toggleMute}>{muted ? "Unmute" : "Mute"}</button>
          <button className="cb red" onClick={hangup}>End</button>
        </div>
      </div>
    )}
  </>);
}
