import decodeOpus from "npm:@audio/decode-opus@1.3.3";
import createMp3Encoder from "npm:@audio/encode-mp3@2.0.2";

function validateDecodedAudio(decoded) {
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
    throw new Error("Для обработки поддерживаются голосовые сообщения длительностью до 10 минут.");
  }
  return { channels, sampleRate, frameCount };
}

async function encodeMp3(channels, sampleRate) {
  const encoder = await createMp3Encoder({ sampleRate, channels: channels.length, bitrate: 128 });
  try {
    const first = encoder.encode(channels);
    const tail = encoder.flush();
    const result = new Uint8Array(first.byteLength + tail.byteLength);
    result.set(first, 0);
    result.set(tail, first.byteLength);
    const finalHeader = encoder.head?.();
    if (finalHeader?.byteLength) result.set(finalHeader.subarray(0, Math.min(finalHeader.byteLength, result.byteLength)), 0);
    if (result.byteLength < 128) throw new Error("MP3 после обработки получился пустым.");
    return result;
  } finally {
    encoder.free();
  }
}

export async function convertOpusToMp3(opusBytes) {
  if (!(opusBytes instanceof Uint8Array) || opusBytes.byteLength === 0) {
    throw new TypeError("Пустой файл OGG/Opus.");
  }
  const decoded = await decodeOpus(opusBytes);
  const { channels, sampleRate } = validateDecodedAudio(decoded);
  return encodeMp3(channels, sampleRate);
}

export async function processOpusToMp3(opusBytes, options = {}) {
  if (!(opusBytes instanceof Uint8Array) || opusBytes.byteLength === 0) {
    throw new TypeError("Пустой файл OGG/Opus.");
  }
  const speed = Number(options.speed ?? 1);
  const gain = Number(options.gain ?? 1);
  if (!Number.isFinite(speed) || speed < 1 || speed > 2) throw new RangeError("Скорость должна быть от 1× до 2×.");
  if (!Number.isFinite(gain) || gain < 0.1 || gain > 3) throw new RangeError("Громкость должна быть от 10% до 300%.");
  const decoded = await decodeOpus(opusBytes);
  const { channels, sampleRate, frameCount } = validateDecodedAudio(decoded);
  const outputLength = Math.max(1, Math.floor(frameCount / speed));
  const processed = channels.map(channel => {
    const output = new Float32Array(outputLength);
    for (let i = 0; i < outputLength; i++) {
      const sourcePosition = Math.min(frameCount - 1, i * speed);
      const left = Math.floor(sourcePosition);
      const right = Math.min(frameCount - 1, left + 1);
      const fraction = sourcePosition - left;
      const sample = channel[left] * (1 - fraction) + channel[right] * fraction;
      output[i] = Math.max(-1, Math.min(1, sample * gain));
    }
    return output;
  });
  return encodeMp3(processed, sampleRate);
}
