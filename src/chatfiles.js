import { upload } from "@vercel/blob/client";
import { api } from "./api.js";

export const MAX = 50 * 1024 * 1024;
export const kindOf = (f) => (f.type.startsWith("image/") ? "image" : f.type.startsWith("video/") ? "video" : f.type.startsWith("audio/") ? "audio" : "file");
export const fmtSize = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB");

export async function shrinkImage(file) {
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

export async function uploadChatFile(file, onPct) {
  const { ticket, uid } = await api("upload-ticket", { scope: "chat" });
  const name = (file.name || "file").replace(/[^\w.-]+/g, "_").slice(-60);
  const blob = await upload(`chat/${uid}/${name}`, file, {
    access: "public", handleUploadUrl: "/api/blob-upload", clientPayload: ticket,
    contentType: file.type || "application/octet-stream", onUploadProgress: (p) => onPct?.(Math.round(p.percentage)),
  });
  return blob.url;
}

// Voice notes. Prefers MP4 audio so iPhones can play them too.
export async function startRecorder() {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const type = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm"].find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || "";
  const rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
  const chunks = []; const t0 = Date.now();
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  rec.start();
  const release = () => stream.getTracks().forEach((t) => t.stop());
  return {
    stop: () => new Promise((resolve) => {
      rec.onstop = () => {
        release();
        const mime = (rec.mimeType || type || "audio/webm").split(";")[0];
        resolve({ file: new File(chunks, `voice-${Date.now()}.${mime.includes("mp4") ? "m4a" : "webm"}`, { type: mime }), seconds: Math.round((Date.now() - t0) / 1000) });
      };
      rec.stop();
    }),
    cancel: () => { rec.onstop = null; try { rec.stop(); } catch {} release(); },
  };
}
