/** The browser only claims a file's type. These checks compare the claim with the first bytes of the file. */
const startsWith = (bytes: Buffer, signature: number[] | string, at = 0) => {
  const expected = typeof signature === 'string' ? Buffer.from(signature, 'latin1') : Buffer.from(signature);
  return bytes.subarray(at, at + expected.length).equals(expected);
};
const isoMedia = (b: Buffer) => startsWith(b, 'ftyp', 4);
const quickTime = (b: Buffer) => isoMedia(b) || ['moov', 'mdat', 'wide', 'free', 'skip'].some((box) => startsWith(b, box, 4));
const wav = (b: Buffer) => startsWith(b, 'RIFF') && startsWith(b, 'WAVE', 8);
const zip = (b: Buffer) => startsWith(b, [0x50, 0x4b, 0x03, 0x04]) || startsWith(b, [0x50, 0x4b, 0x05, 0x06]);
const oldOffice = (b: Buffer) => startsWith(b, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
/** UTF-16 text is full of zero bytes, so its marker is accepted first. Programs and pictures have zero bytes without one. */
const text = (b: Buffer) => startsWith(b, [0xff, 0xfe]) || startsWith(b, [0xfe, 0xff]) || !b.subarray(0, 8192).includes(0);

const TYPES: Record<string, { extension: string; matches: (bytes: Buffer) => boolean }> = {
  'image/jpeg': { extension: '.jpg', matches: (b) => startsWith(b, [0xff, 0xd8, 0xff]) },
  'image/png': { extension: '.png', matches: (b) => startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) },
  'image/webp': { extension: '.webp', matches: (b) => startsWith(b, 'RIFF') && startsWith(b, 'WEBP', 8) },
  'image/gif': { extension: '.gif', matches: (b) => startsWith(b, 'GIF87a') || startsWith(b, 'GIF89a') },
  'video/mp4': { extension: '.mp4', matches: isoMedia },
  'video/quicktime': { extension: '.mov', matches: quickTime },
  'video/webm': { extension: '.webm', matches: (b) => startsWith(b, [0x1a, 0x45, 0xdf, 0xa3]) },
  'video/x-m4v': { extension: '.m4v', matches: isoMedia },
  'application/pdf': { extension: '.pdf', matches: (b) => b.subarray(0, 1024).includes('%PDF-') },
  'audio/mpeg': { extension: '.mp3', matches: (b) => startsWith(b, 'ID3') || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) },
  'audio/mp4': { extension: '.m4a', matches: isoMedia },
  'audio/wav': { extension: '.wav', matches: wav },
  'audio/x-wav': { extension: '.wav', matches: wav },
  'audio/ogg': { extension: '.ogg', matches: (b) => startsWith(b, 'OggS') },
  'text/plain': { extension: '.txt', matches: text },
  'text/csv': { extension: '.csv', matches: text },
  'application/msword': { extension: '.doc', matches: oldOffice },
  'application/vnd.ms-excel': { extension: '.xls', matches: (b) => oldOffice(b) || text(b) }, // Windows labels .csv files this way.
  'application/vnd.ms-powerpoint': { extension: '.ppt', matches: oldOffice },
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': { extension: '.docx', matches: zip },
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': { extension: '.xlsx', matches: zip },
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': { extension: '.pptx', matches: zip },
  'application/zip': { extension: '.zip', matches: zip },
};

export const isAllowedType = (mimeType: string) => Object.hasOwn(TYPES, mimeType);
export const contentMatchesType = (mimeType: string, bytes: Buffer) => isAllowedType(mimeType) && TYPES[mimeType].matches(bytes);
/** Stored files get the extension of their checked type, so a page named `photo.html` is never served as a web page. */
export const extensionFor = (mimeType: string) => (isAllowedType(mimeType) ? TYPES[mimeType].extension : '');
