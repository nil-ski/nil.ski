import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

/**
 * Published images have all metadata stripped (no GPS, no camera data). This step adds back
 * only a rights statement: copyright, creator and the IPTC/PLUS "Data Mining" property set
 * to "Prohibited for AI/ML training", so the reservation travels with each image when copied.
 *
 * The XMP packet is inserted into the existing file (a JPEG APP1 segment or a WebP "XMP "
 * chunk); the image data itself is not re-encoded.
 */

const escapeXml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function xmpPacket({ creator, rights, webStatement }) {
  return `<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
    xmlns:dc="http://purl.org/dc/elements/1.1/"
    xmlns:xmpRights="http://ns.adobe.com/xap/1.0/rights/"
    xmlns:plus="http://ns.useplus.org/ldf/xmp/1.0/">
   <dc:creator><rdf:Seq><rdf:li>${escapeXml(creator)}</rdf:li></rdf:Seq></dc:creator>
   <dc:rights><rdf:Alt><rdf:li xml:lang="x-default">${escapeXml(rights)}</rdf:li></rdf:Alt></dc:rights>
   <xmpRights:Marked>True</xmpRights:Marked>
   <xmpRights:WebStatement>${escapeXml(webStatement)}</xmpRights:WebStatement>
   <plus:DataMining>http://ns.useplus.org/ldf/vocab/DMI-PROHIBITED-AIMLTRAINING</plus:DataMining>
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="r"?>`;
}

/** JPEG: insert an APP1 XMP segment right after SOI (and JFIF APP0, if present). */
function addXmpToJpeg(buf, xmp) {
  if (buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  const payload = Buffer.concat([Buffer.from('http://ns.adobe.com/xap/1.0/\0'), Buffer.from(xmp)]);
  if (payload.length + 2 > 0xffff) return null;
  const segment = Buffer.alloc(4);
  segment.writeUInt16BE(0xffe1, 0);
  segment.writeUInt16BE(payload.length + 2, 2);
  let at = 2;
  if (buf[2] === 0xff && buf[3] === 0xe0) at = 4 + buf.readUInt16BE(4); // skip APP0
  return Buffer.concat([buf.subarray(0, at), segment, payload, buf.subarray(at)]);
}

const chunk = (fourcc, data) => {
  const header = Buffer.alloc(8);
  header.write(fourcc, 0, 'ascii');
  header.writeUInt32LE(data.length, 4);
  return Buffer.concat([header, data, data.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)]);
};

/** WebP: set the XMP flag in the VP8X header (adding one for simple files) and append an "XMP " chunk. */
async function addXmpToWebp(buf, xmp) {
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') return null;
  let body = buf.subarray(12);
  const first = body.toString('ascii', 0, 4);

  if (first === 'VP8X') {
    body = Buffer.from(body);
    body[8] |= 0x04; // XMP metadata present
  } else if (first === 'VP8 ' || first === 'VP8L') {
    const { width, height, hasAlpha } = await sharp(buf).metadata();
    const vp8x = Buffer.alloc(10);
    vp8x[0] = 0x04 | (hasAlpha ? 0x10 : 0);
    vp8x.writeUIntLE(width - 1, 4, 3);
    vp8x.writeUIntLE(height - 1, 7, 3);
    body = Buffer.concat([chunk('VP8X', vp8x), body]);
  } else {
    return null;
  }

  const content = Buffer.concat([Buffer.from('WEBP'), body, chunk('XMP ', Buffer.from(xmp))]);
  const riff = Buffer.alloc(8);
  riff.write('RIFF', 0, 'ascii');
  riff.writeUInt32LE(content.length, 4);
  return Buffer.concat([riff, content]);
}

export function imageRights({ creator, rights, webStatement }) {
  const xmp = xmpPacket({ creator, rights, webStatement });
  return {
    name: 'image-rights',
    hooks: {
      'astro:build:done': async ({ dir, logger }) => {
        const assets = join(fileURLToPath(dir), '_astro');
        const files = await readdir(assets).catch(() => []);
        let tagged = 0;
        for (const name of files) {
          const file = join(assets, name);
          let out = null;
          if (/\.jpe?g$/i.test(name)) out = addXmpToJpeg(await readFile(file), xmp);
          else if (/\.webp$/i.test(name)) out = await addXmpToWebp(await readFile(file), xmp);
          else continue;
          if (out) {
            await writeFile(file, out);
            tagged++;
          } else {
            logger.warn(`could not add rights metadata to ${name}`);
          }
        }
        logger.info(`added rights metadata to ${tagged} image(s)`);
      },
    },
  };
}
