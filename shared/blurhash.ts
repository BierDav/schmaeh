/**
 * BlurHash (https://blurha.sh): a picture as a few colour waves in some 30 characters, so that its colours are there before the
 * picture is. The server writes one for every app icon, the browser draws it.
 */
const BASE83 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~";
/** Waves in each direction. More would not be seen in something as small as an icon. */
const WAVES = 3;
/** 4 characters for size and brightness and the mean colour, then 2 for each further wave. */
const LENGTH = 6 + 2 * (WAVES * WAVES - 1);

const encode = (value: number, length: number) => Array.from({ length }, (_, i) => BASE83[Math.floor(value / 83 ** (length - 1 - i)) % 83]).join("");
const decode = (text: string) => [...text].reduce((value, character) => value * 83 + BASE83.indexOf(character), 0);
const toLinear = (value: number) => { const c = value / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const toSrgb = (value: number) => { const c = Math.min(1, Math.max(0, value)); return Math.round((c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055) * 255); };
const signPow = (value: number, exponent: number) => Math.sign(value) * Math.abs(value) ** exponent;
const clamp = (value: number, max: number) => Math.min(max, Math.max(0, Math.floor(value)));

/** The hash of [size]×[size] opaque RGBA pixels. */
export function blurhash(pixels: Uint8Array, size: number): string {
  const waves = Array.from({ length: WAVES * WAVES }, (_, n) => {
    const across = n % WAVES, down = Math.floor(n / WAVES), sum = [0, 0, 0];
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const share = Math.cos((Math.PI * across * (x + .5)) / size) * Math.cos((Math.PI * down * (y + .5)) / size) * (n ? 2 : 1) / (size * size);
      for (let c = 0; c < 3; c++) sum[c]! += share * toLinear(pixels[(y * size + x) * 4 + c]!);
    }
    return sum;
  });
  const [mean, ...rest] = waves, strongest = clamp(Math.max(...rest.flat().map(Math.abs)) * 166 - 0.5, 82), max = (strongest + 1) / 166;
  const step = (value: number) => clamp(signPow(value / max, 0.5) * 9 + 9.5, 18);
  return encode(WAVES - 1 + (WAVES - 1) * 9, 1) + encode(strongest, 1) + encode(mean!.reduce((all, value) => all * 256 + toSrgb(value), 0), 4)
    + rest.map(wave => encode(wave.reduce((all, value) => all * 19 + step(value), 0), 2)).join("");
}

/** The colours of a hash at the points of a grid, row by row, as CSS writes them. Undefined for anything but one of our hashes. */
export function blurColors(hash: string, grid = WAVES): string[][] | undefined {
  if (hash.length !== LENGTH || [...hash].some(character => !BASE83.includes(character)) || decode(hash[0]!) !== (WAVES - 1) * 10) return;
  const max = (decode(hash[1]!) + 1) / 166, mean = decode(hash.slice(2, 6));
  const waves = Array.from({ length: WAVES * WAVES }, (_, n) => {
    if (!n) return [mean >> 16, (mean >> 8) & 255, mean & 255].map(toLinear);
    const value = decode(hash.slice(4 + n * 2, 6 + n * 2));
    return [Math.floor(value / 361), Math.floor(value / 19) % 19, value % 19].map(part => signPow((part - 9) / 9, 2) * max);
  });
  const at = (x: number, y: number) => `rgb(${[0, 1, 2].map(c => toSrgb(waves.reduce((all, wave, n) => all + wave[c]! * Math.cos(Math.PI * x * (n % WAVES)) * Math.cos(Math.PI * y * Math.floor(n / WAVES)), 0))).join(" ")})`;
  return Array.from({ length: grid }, (_, y) => Array.from({ length: grid }, (_, x) => at((x + .5) / grid, (y + .5) / grid)));
}
