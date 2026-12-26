/**
 * Read the width and height of a JPEG from its start of frame (SOF) marker,
 * without decoding it. Returns undefined if there's no SOF before the first
 * scan, which the codec can't decode either.
 */
export function readJpegSize(
  data: Uint8Array,
): { width: number; height: number } | undefined {
  if (data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8) {
    return undefined;
  }

  let offset = 2;

  while (offset < data.length) {
    // Like libjpeg, skip anything between segments up to the next marker,
    // and the fill bytes before its code
    while (offset < data.length && data[offset] !== 0xff) offset++;
    while (offset < data.length && data[offset] === 0xff) offset++;

    if (offset >= data.length) return undefined;

    const marker = data[offset++]!;

    // Markers without a length: TEM and RST0-7
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;

    // The image data or its end came before a frame header
    if (marker === 0xda || marker === 0xd9) return undefined;

    if (offset + 2 > data.length) return undefined;

    const length = (data[offset]! << 8) | data[offset + 1]!;

    // SOF0-15, except DHT (C4), JPG (C8) and DAC (CC): the length, the
    // sample precision, then the height and width
    if (
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc
    ) {
      if (offset + 7 > data.length) return undefined;

      return {
        height: (data[offset + 3]! << 8) | data[offset + 4]!,
        width: (data[offset + 5]! << 8) | data[offset + 6]!,
      };
    }

    if (length < 2) return undefined;

    offset += length;
  }

  return undefined;
}
