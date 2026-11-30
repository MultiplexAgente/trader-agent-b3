function buildEntry(uri, orderVal) {
  const uriBuf = Buffer.from(uri, 'utf-8');
  
  // Inner message:
  // field 4 (0x22): string uri
  // field 5 (0x2a): message with field 2 (0x10, 0x01) and field 3 (0x18, int64 varint)
  // Let's encode varint for orderVal (e.g. -8)
  const orderVarint = Buffer.from([orderVal, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x01]);
  const subMsg = Buffer.concat([Buffer.from([0x10, 0x01, 0x18]), orderVarint]);
  
  const innerBuf = Buffer.concat([
    Buffer.from([0x22, uriBuf.length]),
    uriBuf,
    Buffer.from([0x2a, subMsg.length]),
    subMsg
  ]);
  
  const innerB64 = innerBuf.toString('base64');
  const innerB64Buf = Buffer.from(innerB64, 'utf-8');
  
  let len1 = uriBuf.length;
  let len2 = innerB64Buf.length;
  
  // Outer item:
  // field 1 (0x0a): string uri
  // field 2 (0x12): string innerB64
  function encodeVarint(n) {
    if (n < 128) return Buffer.from([n]);
    return Buffer.from([(n & 0x7f) | 0x80, n >> 7]);
  }
  
  const itemPayload = Buffer.concat([
    Buffer.from([0x0a]), encodeVarint(len1), uriBuf,
    Buffer.from([0x12]), encodeVarint(len2), innerB64Buf
  ]);
  
  const entry = Buffer.concat([
    Buffer.from([0x0a]), encodeVarint(itemPayload.length), itemPayload
  ]);
  
  return entry;
}

// Compare multiplex-ia build with original
const originalB64 = 'CtUBCk1maWxlOi8vL2MlM0EvVXNlcnMvYW50aG8vLmdlbWluaS9hbnRpZ3Jhdml0eS1pZGUvc2NyYXRjaC9lcHJhamFkZWxpdmVyeTAxLWRlbBKDAQqAAUlrMW1hV3hsT2k4dkwyTWxNMEV2VlhObGNuTXZZVzUwYUc4dkxtZGxiV2x1YVM5aGJuUnBaM0poZG1sMGVTMXBaR1V2YzJOeVlYUmphQzlsY0hKaGFtRmtaV3hwZG1WeWVUQXhMV1JsYkNvTkVBRVkvLy8vLy8vLy8vLy9BUT09CocCCmNmaWxlOi8vL2MlM0EvVXNlcnMvYW50aG8vLmdlbWluaS9hbnRpZ3Jhdml0eS1pZGUvc2NyYXRjaC9wdmEtZGVsaXZlcnktcHJpbWF2ZXJhL2xvamlzdGEtcHJpbWF2ZXJhLTESnwEKnAFJbU5tYVd4bE9pOHZMMk1sTTBFdlZYTmxjbk12WVc1MGFHOHZMbWRsYldsdWFTOWhiblJwWjNKaGRtbDBlUzFwWkdVdmMyTnlZWFJqYUM5d2RtRXRaR1ZzYVhabGNua3RjSEpwYldGMlpYSmhMMnh2YW1semRHRXRjSEpwYldGMlpYSmhMVEVxRFJBQkdQNy8vLy8vLy8vLy93RT0KhgIKYmZpbGU6Ly8vYyUzQS9Vc2Vycy9hbnRoby8uZ2VtaW5pL2FudGlncmF2aXR5LWlkZS9zY3JhdGNoL3B2YS1kZWxpdmVyeS1wcmltYXZlcmEvc2NyaXB0c19wYXJhX3JvZGFyEp8BCpwBSW1KbWFXeGxPaTh2TDJNbE0wRXZWWE5sY25NdllXNTBhRzh2TG1kbGJXbHVhUzloYm5ScFozSmhkbWwwZVMxcFpHVXZjMk55WVhSamFDOXdkbUV0WkdWc2FYWmxjbmt0Y0hKcGJXRjJaWEpoTDNOamNtbHdkSE5mY0dGeVlWOXliMlJoY2lvTkVBRVkvZi8vLy8vLy8vLy9BUT09CsUBCkdmaWxlOi8vL2MlM0EvVXNlcnMvYW50aG8vLmdlbWluaS9hbnRpZ3Jhdml0eS1pZGUvc2NyYXRjaC9hZ2VudGVzLWlhLWxhYhJ6CnhJa2RtYVd4bE9pOHZMMk1sTTBFdlZYTmxjbk12WVc1MGFHOHZMbWRsYldsdWFTOWhiblJwWjNKaGRtbDBlUzFwWkdVdmMyTnlZWFJqYUM5aFoyVnVkR1Z6TFdsaExXeGhZaW9ORUFFWS9QLy8vLy8vLy8vL0FRPT0K3AEKUGZpbGU6Ly8vYyUzQS9Vc2Vycy9hbnRoby8uZ2VtaW5pL2FudGlncmF2aXR5LWlkZS9zY3JhdGNoL2xvY2ZlcnJhbWVudGFzc2otZGVzaWduEocBCoQBSWxCbWFXeGxPaTh2TDJNbE0wRXZWWE5sY25NdllXNTBhRzh2TG1kbGJXbHVhUzloYm5ScFozSmhkbWwwZVMxcFpHVXZjMk55WVhSamFDOXNiMk5tWlhKeVlXMWxiblJoYzNOcUxXUmxjMmxuYmlvTkVBRVkrLy8vLy8vLy8vLy9BUT09Cs0BCktmaWxlOi8vL2MlM0EvVXNlcnMvYW50aG8vLmdlbWluaS9hbnRpZ3Jhdml0eS1pZGUvc2NyYXRjaC9hZ3Jpcm91dGUtMjk5N2U5YWESfgp8SWt0bWFXeGxPaTh2TDJNbE0wRXZWWE5sY25NdllXNTBhRzh2TG1kbGJXbHVhUzloYm5ScFozSmhkbWwwZVMxcFpHVXZjMk55WVhSamFDOWhaM0pwY205MWRHVXRNams1TjJVNVlXRXFEUkFCR1ByLy8vLy8vLy8vL3dFPQqUAQoyZmlsZTovLy9kJTNBL0Rlc2Vudm9sdmltZW50by9Qcm9qZXRvcy9tdWx0aXBsZXgtaWESXgpcSWpKbWFXeGxPaTh2TDJRbE0wRXZSR1Z6Wlc1MmIyeDJhVzFsYm5SdkwxQnliMnBsZEc5ekwyMTFiSFJwY0d4bGVDMXBZU29ORUFFWStmLy8vLy8vLy8vL0FRPT0=';
const origBuf = Buffer.from(originalB64, 'base64');
const multiplexOrig = origBuf.slice(1378);

const multiplexGenerated = buildEntry('file:///d%3A/Desenvolvimento/Projetos/multiplex-ia', 0xf9);
console.log('Original hex:  ', multiplexOrig.toString('hex'));
console.log('Generated hex: ', multiplexGenerated.toString('hex'));
console.log('MATCH:', multiplexOrig.equals(multiplexGenerated));
