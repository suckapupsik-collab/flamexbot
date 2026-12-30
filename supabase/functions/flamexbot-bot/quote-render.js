const QUOTE_PALETTES = [
  ["#24104F", "#6D28D9", "#F5D0FE"],
  ["#111827", "#334155", "#E0F2FE"],
  ["#062E2A", "#0F766E", "#CCFBF1"],
  ["#3F1028", "#BE185D", "#FCE7F3"],
  ["#3B1A08", "#C2410C", "#FFEDD5"],
  ["#172554", "#2563EB", "#DBEAFE"]
];

function escapeXml(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;"
  })[character]);
}

function wrapQuoteText(value, maxChars) {
  const paragraphs = String(value ?? "").replace(/\r/g, "").split("\n");
  const lines = [];
  for (const paragraph of paragraphs) {
    const words = paragraph.trim().split(/\s+/u).filter(Boolean);
    if (!words.length) {
      lines.push("");
      continue;
    }
    let line = "";
    for (const word of words) {
      if (!line) {
        line = word;
        continue;
      }
      if (Array.from(line + " " + word).length <= maxChars) {
        line += " " + word;
      } else {
        lines.push(line);
        line = word;
      }
      while (Array.from(line).length > maxChars) {
        const chars = Array.from(line);
        lines.push(chars.slice(0, maxChars).join(""));
        line = chars.slice(maxChars).join("");
      }
    }
    if (line) lines.push(line);
  }
  return lines;
}

export function buildFlamexQuoteSvg({
  text = "",
  author = "Пользователь",
  username = "",
  timestamp = "",
  mediaLabel = "",
  paletteIndex = 0,
  maxCharacters = 4096
} = {}) {
  const palette = QUOTE_PALETTES[Math.abs(Number(paletteIndex) || 0) % QUOTE_PALETTES.length];
  const cleanText = String(text ?? "").replace(/\u0000/g, "").slice(0, maxCharacters).trim();
  const normalizedText = cleanText || (mediaLabel ? "Сообщение с медиа" : "Пустое сообщение");
  const authorText = String(author || "Пользователь").replace(/\s+/g, " ").trim().slice(0, 42);
  const usernameText = String(username || "").replace(/^@/, "").slice(0, 36);
  const dateText = String(timestamp || "").slice(0, 42);
  let fontSize = normalizedText.length > 900 ? 12 : normalizedText.length > 620 ? 14 : normalizedText.length > 340 ? 17 : normalizedText.length > 180 ? 20 : 24;
  let maxChars = Math.max(34, Math.floor(424 / (fontSize * 0.58)));
  let lineHeight = fontSize * 1.28;
  let maxLines = Math.max(7, Math.floor((408 - 166) / lineHeight) + 1);
  let lines = wrapQuoteText(normalizedText, maxChars);
  while (lines.length > maxLines && fontSize > 11) {
    fontSize -= 1;
    maxChars = Math.max(34, Math.floor(424 / (fontSize * 0.58)));
    lineHeight = fontSize * 1.28;
    maxLines = Math.max(7, Math.floor((408 - 166) / lineHeight) + 1);
    lines = wrapQuoteText(normalizedText, maxChars);
  }
  const clipped = lines.length > maxLines;
  if (clipped) lines = [...lines.slice(0, Math.max(1, maxLines - 1)), "…"];
  const textStartY = 166;
  const textSvg = lines.map((line, index) =>
    '<tspan x="54" dy="' + (index === 0 ? 0 : lineHeight) + '">' + escapeXml(line || " ") + "</tspan>"
  ).join("");
  const initial = Array.from(authorText).filter(char => /[\p{L}\p{N}]/u.test(char)).slice(0, 2).join("").toUpperCase() || "F";
  const mediaSvg = mediaLabel
    ? '<g><rect x="54" y="426" rx="11" width="118" height="27" fill="#FFFFFF" fill-opacity=".12" stroke="#FFFFFF" stroke-opacity=".14"/><text x="113" y="444" text-anchor="middle" font-family="DejaVu Sans, sans-serif" font-size="10" font-weight="700" fill="#FFFFFF">' + escapeXml(mediaLabel.toUpperCase().slice(0, 18)) + '</text></g>'
    : "";
  const clippedSvg = clipped
    ? '<text x="458" y="444" text-anchor="end" font-family="DejaVu Sans, sans-serif" font-size="9" fill="#FFFFFF" fill-opacity=".55">Текст сокращён</text>'
    : "";
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${palette[0]}"/>
      <stop offset="100%" stop-color="${palette[1]}"/>
    </linearGradient>
    <linearGradient id="accent" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="${palette[2]}"/>
      <stop offset="100%" stop-color="#FFFFFF" stop-opacity=".58"/>
    </linearGradient>
    <clipPath id="card"><rect x="12" y="12" width="488" height="488" rx="38"/></clipPath>
  </defs>
  <g clip-path="url(#card)">
    <rect width="512" height="512" fill="url(#bg)"/>
    <circle cx="465" cy="38" r="118" fill="#FFFFFF" fill-opacity=".055"/>
    <circle cx="20" cy="505" r="158" fill="#000000" fill-opacity=".08"/>
    <rect x="28" y="28" width="456" height="456" rx="28" fill="#080812" fill-opacity=".26" stroke="#FFFFFF" stroke-opacity=".16"/>
    <rect x="48" y="48" width="5" height="42" rx="2.5" fill="url(#accent)"/>
    <circle cx="79" cy="70" r="22" fill="#FFFFFF" fill-opacity=".16" stroke="#FFFFFF" stroke-opacity=".2"/>
    <text x="79" y="75" text-anchor="middle" font-family="DejaVu Sans, sans-serif" font-size="13" font-weight="700" fill="#FFFFFF">${escapeXml(initial)}</text>
    <text x="112" y="67" font-family="DejaVu Sans, sans-serif" font-size="16" font-weight="700" fill="#FFFFFF">${escapeXml(authorText)}</text>
    <text x="112" y="87" font-family="DejaVu Sans, sans-serif" font-size="10" fill="#FFFFFF" fill-opacity=".68">${escapeXml(usernameText ? "@" + usernameText : "FLAMEX USER")}</text>
    <path d="M48 113H464" stroke="#FFFFFF" stroke-opacity=".16"/>
    <text x="50" y="150" font-family="Georgia, DejaVu Serif, serif" font-size="48" fill="${palette[2]}" fill-opacity=".95">“</text>
    <text x="54" y="${textStartY}" font-family="DejaVu Sans, sans-serif" font-size="${fontSize}" font-weight="500" fill="#FFFFFF" xml:space="preserve">${textSvg}</text>
    ${mediaSvg}
    ${clippedSvg}
    <path d="M48 462H464" stroke="#FFFFFF" stroke-opacity=".15"/>
    <text x="50" y="478" font-family="DejaVu Sans, sans-serif" font-size="9" letter-spacing="1.8" font-weight="700" fill="#FFFFFF" fill-opacity=".72">FLAMEX QUOTES</text>
    <text x="462" y="478" text-anchor="end" font-family="DejaVu Sans, sans-serif" font-size="9" fill="#FFFFFF" fill-opacity=".54">${escapeXml(dateText)}</text>
  </g>
</svg>`;
}

export const FLAMEX_QUOTE_PALETTE_COUNT = QUOTE_PALETTES.length;
export { escapeXml as escapeFlamexQuoteXml, wrapQuoteText as wrapFlamexQuoteText };
