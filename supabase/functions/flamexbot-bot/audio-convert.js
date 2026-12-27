import decodeOpus from "npm:@audio/decode-opus@1.3.3";
import createMp3Encoder from "npm:@audio/encode-mp3@2.0.2";

export async function convertOpusToMp3(opusBytes) {
  if (!(opusBytes instanceof Uint8Array) || opusBytes.byteLength === 0) {
    throw new TypeError("Пустой файл OGG/Opus.");
  }
  const decoded = await decodeOpus(opusBytes);
  const channels = Array.isArray(decoded?.channelData) ? decoded.channelData.slice(0, 2) : [];
  const sampleRate = Number(decoded?.sampleRate);
  if (!channels.length || channels.some(channel => !(channel instanceof Float32Array) || channel.length === 0)) {
    throw new Error("Не удалось декодировать голосовое OGG/Opus.");
  }
  if (![32000, 44100, 48000].includes(sampleRate)) {
    throw new Error("Неподдерживаемая частота аудио: " + sampleRate + " Гц.");
  }
  const frameCount = Math.min(...channels.map(channel => channel.length));
  if (frameCount > sampleRate * 60 * 10) {
    throw new Error("Для конвертации поддерживаются голосовые сообщения длительностью до 10 минут.");
  }
  const encoder = await createMp3Encoder({
    sampleRate,
    channels: channels.length,
    bitrate: 128,
  });
  try {
    const first = encoder.encode(channels);
    const tail = encoder.flush();
    const result = new Uint8Array(first.byteLength + tail.byteLength);
    result.set(first, 0);
    result.set(tail, first.byteLength);
    const finalHeader = encoder.head?.();
    if (finalHeader?.byteLength) result.set(finalHeader.subarray(0, Math.min(finalHeader.byteLength, result.byteLength)), 0);
    if (result.byteLength < 128) throw new Error("MP3 после конвертации получился пустым.");
    return result;
  } finally {
    encoder.free();
  }
}
