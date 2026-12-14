import { handleUpload } from "@vercel/blob/client";
import { handler, httpErr } from "./_lib.js";
import { sign } from "./_sign.js";

const CHAT_TYPES = [
  "image/*", "video/*", "audio/*", "application/pdf", "text/plain", "application/zip",
  "application/msword", "application/vnd.ms-excel", "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
];

export default handler(async (req, res) => {
  if (req.method !== "POST") throw httpErr(405, "Use POST.");
  const json = await handleUpload({
    body: req.body,
    request: req,
    onBeforeGenerateToken: async (pathname, clientPayload) => {
      const [scope, uid, exp, sig] = String(clientPayload || "").split(".");
      if (!["flare", "chat"].includes(scope) || !uid || !exp || sig !== sign(`${scope}.${uid}.${exp}`) || Date.now() > Number(exp)) throw new Error("Upload not allowed.");
      if (!pathname.startsWith(`${scope}/${uid}/`)) throw new Error("Bad upload path.");
      return {
        allowedContentTypes: scope === "chat" ? CHAT_TYPES : ["image/*", "video/*"],
        maximumSizeInBytes: 50 * 1024 * 1024,
        addRandomSuffix: true,
        tokenPayload: uid,
      };
    },
    onUploadCompleted: async () => {},
  });
  res.json(json);
});
