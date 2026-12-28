import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeFnv1aHex,
  decodeCodePacket,
  encodeBytesToCodePacket,
  isPappoCodePacket,
  isSafeInlineMime,
  joinPacketChunks,
  splitPacketIntoChunks,
  summarizeCodePacket,
} from './fileCodeEngine';

test('encodes and decodes UTF-8 text losslessly with gzip or b64', async () => {
  const originalText = 'Pappo Cloud preserva arquivos como código interno! '.repeat(40);
  const bytes = new TextEncoder().encode(originalText);

  const { packet, summary } = await encodeBytesToCodePacket(
    bytes,
    'relatorio-2026.txt',
    'text/plain; charset=utf-8'
  );

  assert.equal(isPappoCodePacket(packet), true);
  assert.equal(summary.fileName, 'relatorio-2026.txt');
  assert.equal(summary.originalSize, bytes.byteLength);
  assert.equal(summary.checksum, computeFnv1aHex(bytes));
  assert.equal(summary.codec, 'gz64');

  const parsedSummary = summarizeCodePacket(packet);
  assert.ok(parsedSummary);
  assert.equal(parsedSummary.checksum, summary.checksum);

  const decoded = await decodeCodePacket(packet);
  assert.equal(new TextDecoder().decode(decoded.bytes), originalText);
  assert.equal(decoded.originalSize, bytes.byteLength);
});

test('encodes binary PNG bytes using b64 and preserves every byte', async () => {
  const binary = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 1, 2, 3, 255, 128, 64]);
  const { packet, summary } = await encodeBytesToCodePacket(binary, 'foto|teste.png', 'image/png');

  assert.equal(summary.codec, 'b64');
  assert.equal(summary.fileName, 'foto teste.png');

  const decoded = await decodeCodePacket(packet);
  assert.deepEqual(Array.from(decoded.bytes), Array.from(binary));
  assert.equal(decoded.safeInline, true);
});

test('detects checksum tampering when packet payload is altered', async () => {
  const bytes = new Uint8Array([10, 20, 30, 40, 50, 60]);
  const { packet } = await encodeBytesToCodePacket(bytes, 'dados.bin', 'application/octet-stream');
  const tampered = packet.slice(0, -1) + (packet.endsWith('A') ? 'B' : 'A');

  await assert.rejects(() => decodeCodePacket(tampered), /integridade|checksum|tamanho/i);
});

test('splits and rejoins large packets cleanly across chunks', () => {
  const fakePacket = 'PAPPO-CODE-V1|' + 'X'.repeat(5000);
  const chunks = splitPacketIntoChunks(fakePacket, 1500);
  assert.equal(chunks.length, 4);
  assert.equal(joinPacketChunks(chunks), fakePacket);
});

test('classifies safe inline MIME types accurately', () => {
  assert.equal(isSafeInlineMime('image/jpeg'), true);
  assert.equal(isSafeInlineMime('application/pdf'), true);
  assert.equal(isSafeInlineMime('video/mp4'), true);
  assert.equal(isSafeInlineMime('image/svg+xml'), false);
  assert.equal(isSafeInlineMime('text/html'), false);
});
