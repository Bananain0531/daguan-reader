export const kindleFile = (bytes, name = 'Example.mobi') => new File([bytes], name, {lastModified: 123456});
const exthRecord = (type, value) => {
  const bytes = typeof value === 'number' ? Buffer.alloc(4) : Buffer.from(value);
  if (typeof value === 'number') bytes.writeUInt32BE(value);
  const header = Buffer.alloc(8); header.writeUInt32BE(type); header.writeUInt32BE(bytes.length + 8, 4);
  return Buffer.concat([header, bytes]);
};
const exth = records => {
  const body = Buffer.concat(records), header = Buffer.alloc(12);
  header.write('EXTH'); header.writeUInt32BE(body.length + 12, 4); header.writeUInt32BE(records.length, 8);
  return Buffer.concat([header, body]);
};
function pdb(records, name = 'Example') {
  const header = Buffer.alloc(78 + records.length * 8 + 2);
  header.write(name.slice(0, 31)); header.write('BOOKMOBI', 60); header.writeUInt16BE(records.length, 76);
  let offset = header.length;
  for (const [index, record] of records.entries()) {header.writeUInt32BE(offset, 78 + index * 8); offset += record.length;}
  return Buffer.concat([header, ...records]);
}

export const packKindleRecords = pdb;
export function splitKindleRecords(bytes) {
  const count = bytes.readUInt16BE(76);
  const offsets = Array.from({length: count}, (_, index) => bytes.readUInt32BE(78 + index * 8));
  return offsets.map((offset, index) => Buffer.from(bytes.subarray(offset, offsets[index + 1] ?? bytes.length)));
}
export function makeMobi(html, {title = 'A &amp; B', author = 'Sample Author', encryption = 0, declaredSize, extra = []} = {}) {
  const text = Buffer.from(html), titleBytes = Buffer.from(title);
  const extension = exth([exthRecord(100, author), exthRecord(101, 'Test Press'), exthRecord(524, 'en'), ...extra]);
  const header = Buffer.alloc(248);
  header.writeUInt16BE(1); header.writeUInt32BE(declaredSize ?? text.length, 4); header.writeUInt16BE(1, 8);
  header.writeUInt16BE(65535, 10); header.writeUInt16BE(encryption, 12);
  header.write('MOBI', 16); header.writeUInt32BE(232, 20); header.writeUInt32BE(2, 24); header.writeUInt32BE(65001, 28);
  header.writeUInt32BE(101, 32); header.writeUInt32BE(6, 36); header.writeUInt32BE(248 + extension.length, 84); header.writeUInt32BE(titleBytes.length, 88);
  header.writeUInt32BE(2, 108); header.writeUInt32BE(0xffffffff, 112); header.writeUInt32BE(64, 128); header.writeUInt32BE(0xffffffff, 244);
  return pdb([Buffer.concat([header, extension, titleBytes]), text]);
}

