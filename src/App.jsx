import { useEffect, useRef, useState } from "react";
import { onAuthStateChanged, signOut } from "firebase/auth";
import { updateDoc, collection, deleteDoc, doc, limit, onSnapshot, orderBy, query, serverTimestamp, setDoc, where } from "firebase/firestore";
import { auth, db } from "./firebase.js";
import { api } from "./api.js";
import Intro from "./Intro.jsx";
import Auth from "./Auth.jsx";
import Admin from "./Admin.jsx";
import Settings from "./Settings.jsx";
import { t } from "./i18n.js";
import Chat, { chatId, isUnread, keysOf } from "./Chat.jsx";
import CallLayer from "./Call.jsx";
import { disablePush, enablePush, pushState } from "./push.js";
import { I } from "./icons.jsx";
import { Detail, Explore, Home, Orders, Profile, Sell } from "./screens.jsx";

const NAV = [["home", I.home, "Home"], ["explore", I.grid, "Explore"], ["sell", I.plus, "Sell"], ["chat", I.chat, "Chat"], ["orders", I.bag, "Orders"], ["profile", I.user, "Profile"]];
const secs = (t) => (t && t.seconds ? t.seconds : 0);

export default function App() {
  const [intro, setIntro] = useState(() => !sessionStorage.getItem("flare-intro"));
  const [user, setUser] = useState(undefined);
  const [profile, setProfile] = useState(null);
  const [items, setItems] = useState([]);
  const [favs, setFavs] = useState(new Set());
  const [chats, setChats] = useState([]);
  const [chatsReady, setChatsReady] = useState(false);
  const [blocked, setBlocked] = useState(new Set());
  const [chatWith, setChatWith] = useState(null);
  const [callTo, setCallTo] = useState(null);
  const [tab, setTab] = useState("home");
  const [cat, setCat] = useState("");
  const [authOpen, setAuthOpen] = useState(false);
  const [detail, setDetail] = useState(null);
  const [toast, setToast] = useState("");
  const [isAdmin, setIsAdmin] = useState(false);
  const [, setTick] = useState(0);
  const tabRef = useRef(tab); tabRef.current = tab;
  const blockedRef = useRef(blocked); blockedRef.current = blocked;
  const seen = useRef(null);
  const pendingChat = useRef(new URLSearchParams(location.search).get("chat"));

  useEffect(() => onAuthStateChanged(auth, setUser), []);
  useEffect(() => {
    if (!user) return setIsAdmin(false);
    api("admin", { view: "me" }).then((r) => setIsAdmin(!!r.admin)).catch(() => setIsAdmin(false));
  }, [user]);
  useEffect(() => onSnapshot(query(collection(db, "listings"), orderBy("createdAt", "desc"), limit(120)),
    (s) => setItems(s.docs.map((d) => ({ id: d.id, ...d.data() }))), () => {}), []);
  useEffect(() => {
    if (!user) { setProfile(null); setFavs(new Set()); return; }
    const a = onSnapshot(doc(db, "users", user.uid), (s) => setProfile(s.data() || {}), () => {});
    const b = onSnapshot(collection(db, "users", user.uid, "favs"), (s) => setFavs(new Set(s.docs.map((d) => d.id))), () => {});
    return () => { a(); b(); };
  }, [user]);

  // Public chat profile (name only) so people can find you by searching
  useEffect(() => {
    if (!user) return;
    const sync = () => {
      const name = (user.displayName || "Member").trim().slice(0, 60);
      setDoc(doc(db, "profiles", user.uid), { uid: user.uid, name, nameLower: name.toLowerCase(), nameKeys: keysOf(name), updatedAt: serverTimestamp() }, { merge: true }).catch(() => {});
    };
    sync();
    const t = setTimeout(sync, 3000);
    return () => clearTimeout(t);
  }, [user]);

  // People I blocked
  useEffect(() => {
    if (!user) { setBlocked(new Set()); return; }
    return onSnapshot(query(collection(db, "blocks"), where("blocker", "==", user.uid)),
      (s) => setBlocked(new Set(s.docs.map((d) => d.data().blocked))), () => {});
  }, [user]);

  // My conversations, plus a pop-up when a new message arrives while I'm on another screen
  useEffect(() => {
    if (!user) { setChats([]); setChatsReady(false); seen.current = null; return; }
    return onSnapshot(query(collection(db, "chats"), where("members", "array-contains", user.uid)),
      (s) => {
        const list = s.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: "estimate" }) }));
        if (seen.current) {
          list.forEach((c) => {
            if (c.lastFrom && c.lastFrom !== user.uid && secs(c.lastAt) > (seen.current[c.id] || 0) && tabRef.current !== "chat" && !blockedRef.current.has(c.lastFrom)) {
              setToast(`New message from ${c.names?.[c.lastFrom] || "someone"}`);
            }
          });
        }
        // Tell senders their messages reached this phone (two grey ticks)
        list.forEach((c) => {
          const at = (t) => t?.toMillis?.() || 0;
          if (c.lastFrom && c.lastFrom !== user.uid && at(c.lastAt) > at(c.delivered?.[user.uid])) {
            updateDoc(doc(db, "chats", c.id), { ["delivered." + user.uid]: serverTimestamp() }).catch(() => {});
          }
        });
        seen.current = Object.fromEntries(list.map((c) => [c.id, secs(c.lastAt)]));
        setChats(list); setChatsReady(true);
      }, () => {});
  }, [user]);
  const unread = user ? chats.filter((c) => !blocked.has(c.members.find((m) => m !== user.uid)) && isUnread(c, user.uid)).length : 0;

  // Refresh the push token each session if notifications are already allowed
  useEffect(() => {
    if (user) pushState().then((s) => s === "granted" && enablePush(false)).catch(() => {});
  }, [user]);

  // Opened from a notification: /?chat=<their id>
  useEffect(() => {
    const uid = pendingChat.current;
    if (!uid || !user || !chatsReady) return;
    pendingChat.current = null;
    history.replaceState({}, "", "/");
    const c = chats.find((x) => x.id === chatId(user.uid, uid));
    setChatWith({ uid, name: c?.names?.[uid] || "Member" });
    setTab("chat");
  }, [user, chatsReady]);

  // Back from Paystack: confirm the payment with the server, then show the order.
  useEffect(() => {
    const ref = new URLSearchParams(location.search).get("reference");
    if (!ref || user === undefined) return;
    history.replaceState({}, "", "/");
    if (!user) return setAuthOpen(true);
    api("verify", { reference: ref })
      .then((r) => { setToast(`Payment confirmed: ${r.title}`); setTab("orders"); })
      .catch((e) => setToast(e.message));
  }, [user]);
  useEffect(() => { if (toast) { const t = setTimeout(() => setToast(""), 5000); return () => clearTimeout(t); } }, [toast]);

  const needAuth = () => setAuthOpen(true);
  const onFav = (id) => {
    if (!user) return needAuth();
    const r = doc(db, "users", user.uid, "favs", id);
    favs.has(id) ? deleteDoc(r) : setDoc(r, { at: Date.now() });
  };
  const open = (i) => setDetail(i);
  const go = (t) => { setTab(t); window.scrollTo(0, 0); };
  const finishIntro = () => { sessionStorage.setItem("flare-intro", "1"); setIntro(false); };
  const startChat = (uid, name) => { setDetail(null); setChatWith({ uid, name: name || "Seller" }); go("chat"); };
  const logout = async () => { await disablePush(); signOut(auth); };

  return (<>
    {intro && <Intro onDone={finishIntro} />}
    <header className="nav">
      <a className="brand" href="/"><img src="/logo.svg" alt="" />Flare</a>
      {isAdmin && <button className="adminbtn" onClick={() => go("admin")}>Admin</button>}
      {user === null && <button className="signin" onClick={needAuth}>Sign in</button>}
    </header>
    <main>
      {tab === "home" && <Home user={user} items={items} favs={favs} onFav={onFav} onOpen={open} go={go} setCat={setCat} startPost={() => go("sell")} />}
      {tab === "explore" && <Explore items={items} favs={favs} onFav={onFav} onOpen={open} cat={cat} setCat={setCat} />}
      {tab === "sell" && <Sell user={user} profile={profile} openAuth={needAuth} onPosted={() => { setToast("Your listing is live."); go("profile"); }} />}
      {tab === "chat" && <Chat user={user} chats={chats} blocked={blocked} openWith={chatWith} onOpened={() => setChatWith(null)} onCall={setCallTo} openAuth={needAuth} />}
      {tab === "orders" && <Orders user={user} openAuth={needAuth} />}
      {tab === "profile" && user && <Settings user={user} onChanged={() => setTick((n) => n + 1)} />}
      {tab === "profile" && <Profile user={user} profile={profile} items={items} favs={favs} onOpen={open} openAuth={needAuth} signOut={logout} />}
      {tab === "admin" && isAdmin && <Admin />}
    </main>
    <nav className="dock" aria-label="Main">
      {NAV.map(([k, icon, label]) => (
        <button key={k} className={`${tab === k ? "on" : ""} ${k === "sell" ? "sellbtn" : ""}`} aria-label={label} onClick={() => go(k)}>
          {icon}<small>{t(label)}</small>
          {k === "chat" && unread > 0 && <b className="dot">{unread > 9 ? "9+" : unread}</b>}
        </button>
      ))}
    </nav>
    {toast && <div className="toast" role="status">{toast}</div>}
    {authOpen && <Auth onClose={() => setAuthOpen(false)} />}
    {detail && <Detail i={detail} user={user} isAdmin={isAdmin} onChat={startChat} onClose={() => setDetail(null)} openAuth={() => { setDetail(null); needAuth(); }} />}
    {user && <CallLayer user={user} request={callTo} onRequestDone={() => setCallTo(null)} onChat={startChat} />}
  </>);
}
