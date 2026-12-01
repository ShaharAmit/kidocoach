#!/usr/bin/env node
/**
 * Gemini TTS for one activity part, read from docs/routines_manifest.json (en) or
 * docs/routines_manifest.{lang}.json.
 * Same model, voice and request shape as the runtime greeting generator (functions/src/index.ts),
 * on Vertex AI with Application Default Credentials — no API key.
 *
 *   node tts.js --id wake_up --lang he --part p2 --out part2.wav [--option a] [--slow] [--voice Aoede]
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../../../..');
const { GoogleGenAI } = require(path.join(ROOT, 'functions/node_modules/@google/genai'));

const MODEL = 'gemini-3.8-flash-tts';
const STYLES = {
  Encouraging: 'encouraging and supportive, speaking warmly to a young child',
  Cheerful: 'energetic, cheerful and motivating',
  Relaxing: 'calm, soft and soothing bedtime tone',
};
const SLOW = ', at a slightly slower, relaxed pace with short pauses between sentences';

function args() {
  const out = { option: 'a', lang: 'en', voice: 'Aoede' };
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i].replace(/^--/, '');
    if (key === 'slow') out.slow = true;
    else out[key] = argv[(i += 1)];
  }
  for (const required of ['id', 'part', 'out']) {
    if (!out[required]) throw new Error(`--${required} is required`);
  }
  return out;
}

function toWav(audio) {
  if (audio.subarray(0, 4).toString() === 'RIFF') return audio;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + audio.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(24000, 24);
  header.writeUInt32LE(48000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(audio.length, 40);
  return Buffer.concat([header, audio]);
}

async function main() {
  const a = args();
  const file = a.lang === 'en' ? 'routines_manifest.json' : `routines_manifest.${a.lang}.json`;
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', file), 'utf8'));
  const part = manifest.find((e) => e.id === a.id)?.[`opt_${a.option}`]?.[a.part];
  const text = part?.text;
  if (!text) throw new Error(`${a.id}.opt_${a.option}.${a.part} is not in docs/${file}`);
  const style = STYLES[part.prompt] + (a.slow ? SLOW : '');

  const client = new GoogleGenAI({
    vertexai: true,
    project: process.env.GCLOUD_PROJECT || 'kids-routine-coach-app',
    location: 'global',
  });
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await client.models.generateContent({
        model: MODEL,
        contents: [{ role: 'user', parts: [{ text, speechMetadata: { style } }] }],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: a.voice } } },
        },
      });
      const data = response?.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData?.data;
      if (!data) throw new Error('Gemini returned no audio');
      fs.mkdirSync(path.dirname(path.resolve(a.out)), { recursive: true });
      fs.writeFileSync(a.out, toWav(Buffer.isBuffer(data) ? data : Buffer.from(data, 'base64')));
      console.log(`${a.out}  [${a.lang} ${a.part}] style: ${style}`);
      return;
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError;
}

main().catch((err) => {
  console.error(`tts failed: ${err.message}`);
  process.exit(1);
});
