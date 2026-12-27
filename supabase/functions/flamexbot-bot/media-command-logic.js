const FRAKTUR = {
  A:"𝔸",B:"𝔹",C:"ℂ",D:"𝔻",E:"𝔼",F:"𝔽",G:"𝔾",H:"ℍ",I:"𝕀",J:"𝕁",K:"𝕂",L:"𝕃",M:"𝕄",N:"ℕ",O:"𝕆",P:"ℙ",Q:"ℚ",R:"ℝ",S:"𝕊",T:"𝕋",U:"𝕌",V:"𝕍",W:"𝕎",X:"𝕏",Y:"𝕐",Z:"ℤ",
  a:"𝕒",b:"𝕓",c:"𝕔",d:"𝕕",e:"𝕖",f:"𝕗",g:"𝕘",h:"𝕙",i:"𝕚",j:"𝕛",k:"𝕜",l:"𝕝",m:"𝕞",n:"𝕟",o:"𝕠",p:"𝕡",q:"𝕢",r:"𝕣",s:"𝕤",t:"𝕥",u:"𝕦",v:"𝕧",w:"𝕨",x:"𝕩",y:"𝕪",z:"𝕫"
};

export function convertFlamexFont(input) {
  return Array.from(String(input ?? ""), character => FRAKTUR[character] || character).join("");
}

export function getStoryTileBounds(width, height, row, column) {
  if (![width, height, row, column].every(Number.isInteger) ||
      width < 3 || height < 3 || row < 0 || row > 2 || column < 0 || column > 2) {
    throw new RangeError("Invalid 3×3 story tile coordinates");
  }
  const x = Math.floor(column * width / 3);
  const y = Math.floor(row * height / 3);
  const right = Math.floor((column + 1) * width / 3);
  const bottom = Math.floor((row + 1) * height / 3);
  return { x, y, width: right - x, height: bottom - y };
}

export function getAudioCommandSource(source) {
  if (source?.audio?.file_id) {
    const mimeType = String(source.audio.mime_type || "audio/mpeg").toLowerCase();
    const fileName = String(source.audio.file_name || (mimeType === "audio/mp4" ? "audio.m4a" : "audio.mp3"));
    return {
      kind: "audio",
      fileId: String(source.audio.file_id),
      fileName,
      mimeType,
      extension: fileName.toLowerCase().match(/\.(mp3|m4a|ogg|oga)$/)?.[1] ||
        (mimeType === "audio/mp4" ? "m4a" : mimeType.includes("ogg") || mimeType.includes("opus") ? "ogg" : "mp3")
    };
  }
  if (source?.voice?.file_id) {
    return {
      kind: "voice",
      fileId: String(source.voice.file_id),
      fileName: "voice.ogg",
      mimeType: "audio/ogg",
      extension: "ogg"
    };
  }
  const document = source?.document;
  if (document?.file_id) {
    const fileName = String(document.file_name || "audio-file");
    const mimeType = String(document.mime_type || "").toLowerCase();
    const extension = fileName.toLowerCase().match(/\.(mp3|m4a|ogg|oga)$/)?.[1] || "";
    const supportedMime = ["audio/mpeg", "audio/mp4", "audio/ogg", "audio/opus", "application/ogg"].includes(mimeType);
    if (!extension && !supportedMime) return null;
    const inferredExtension = extension || (mimeType === "audio/mp4" ? "m4a" : mimeType.includes("ogg") || mimeType.includes("opus") ? "ogg" : "mp3");
    const mimeByExtension = inferredExtension === "m4a" ? "audio/mp4" : inferredExtension === "ogg" || inferredExtension === "oga" ? "audio/ogg" : "audio/mpeg";
    const inferredMime = supportedMime ? mimeType : mimeByExtension;
    return { kind: "document", fileId: String(document.file_id), fileName, mimeType: inferredMime, extension: inferredExtension };
  }
  return null;
}


export function isBusinessCommandText(value) {
  return /^[./][a-zа-яё0-9]/iu.test(String(value ?? "").trim());
}

export function getFlamexStickerSetName(userId, botUsername = "flamexgame") {
  const ownerId = String(userId ?? "").trim();
  const botName = String(botUsername ?? "").replace(/^@/, "").replace(/[^a-zA-Z0-9_]/g, "").toLowerCase();
  if (!/^\d{1,20}$/.test(ownerId) || !botName) {
    throw new TypeError("Invalid Telegram sticker-set owner or bot username.");
  }
  const suffix = "_by_" + botName;
  const name = ("flamex_" + ownerId).slice(0, 64 - suffix.length) + suffix;
  if (!/^[a-z][a-z0-9_]*$/i.test(name) || /__/.test(name) || name.length > 64) {
    throw new RangeError("Generated Telegram sticker-set name is invalid.");
  }
  return name;
}

export function buildFlamexStickerSetTitle(user = {}) {
  const username = String(user.username ?? "").replace(/^@/, "").trim();
  const fullName = [user.first_name, user.last_name]
    .map(value => String(value ?? "").trim())
    .filter(Boolean)
    .join(" ");
  const displayName = username ? "@" + username : (fullName || "Пользователь");
  const suffix = " Стикер пак | by @flamexgame";
  const maxNameLength = 64 - Array.from(suffix).length;
  const safeName = Array.from(displayName).slice(0, maxNameLength).join("").trimEnd() || "Пользователь";
  return safeName + suffix;
}
