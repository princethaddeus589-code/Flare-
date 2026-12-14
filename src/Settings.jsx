import { useState } from "react";
import { updateProfile } from "firebase/auth";
import { collection, doc, getDocs, query, setDoc, updateDoc, where } from "firebase/firestore";
import { auth, db } from "./firebase.js";
import { shrinkImage, uploadChatFile } from "./chatfiles.js";
import { keysOf } from "./Chat.jsx";
import { LANGS, t, getLang, setLang } from "./i18n.js";

export default function Settings({ user, onChanged }) {
  const [name, setName] = useState(user.displayName || "");
  const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false);
  const run = async (fn) => {
    setBusy(true); setMsg("");
    try { await fn(); setMsg(t("Saved")); onChanged(); } catch (e) { setMsg(e.message || "Could not save."); }
    setBusy(false);
  };
  const saveName = () => run(async () => {
    const n = name.trim().slice(0, 60);
    if (n.length < 2) throw new Error("Name is too short.");
    await updateProfile(auth.currentUser, { displayName: n });
    await setDoc(doc(db, "profiles", user.uid), { uid: user.uid, name: n, nameLower: n.toLowerCase(), nameKeys: keysOf(n) }, { merge: true });
    const chats = await getDocs(query(collection(db, "chats"), where("members", "array-contains", user.uid)));
    await Promise.all(chats.docs.map((c) => updateDoc(c.ref, { ["names." + user.uid]: n })));
  });
  const savePhoto = (e) => {
    const f = e.target.files[0]; e.target.value = "";
    if (f) run(async () => {
      const url = await uploadChatFile(await shrinkImage(f), () => {});
      await updateProfile(auth.currentUser, { photoURL: url });
      const n = user.displayName || "Member";
      await setDoc(doc(db, "profiles", user.uid), { uid: user.uid, name: n, nameLower: n.toLowerCase(), nameKeys: keysOf(n), photo: url }, { merge: true });
    });
  };
  return (
    <section className="settings">
      <h3>{t("Settings")}</h3>
      <label className="set-photo">
        {user.photoURL ? <img src={user.photoURL} alt="" /> : <span>{(name || "?")[0].toUpperCase()}</span>}
        <b>{t("Change photo")}</b><input type="file" accept="image/*" hidden disabled={busy} onChange={savePhoto} />
      </label>
      <label>{t("Name")}<input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></label>
      <button type="button" disabled={busy} onClick={saveName}>{t("Save")}</button>
      <label>{t("Language")}
        <select value={getLang()} onChange={(e) => { setLang(e.target.value); onChanged(); }}>
          {Object.entries(LANGS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </label>
      {msg && <p>{msg}</p>}
    </section>
  );
}
