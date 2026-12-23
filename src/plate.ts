/**
 * Many icons are drawn for one kind of background and see-through elsewhere: a black sign cannot be seen in the dark. Says from the
 * pixels of an icon (RGBA) which background it was drawn for, or nothing where it brings its own or can be seen on both.
 */
export function plateFor(pixels: ArrayLike<number>): "light" | "dark" | "" {
  let clear = 0, solid = 0, black = 0, white = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3]! < 128) { clear++; continue; }
    solid++;
    const light = (pixels[i]! * .299 + pixels[i + 1]! * .587 + pixels[i + 2]! * .114) / 255;
    if (light < .22) black++; else if (light > .85) white++;
  }
  if (!solid || clear < (clear + solid) * .06) return "";
  return black > solid * .2 && black > white ? "light" : white > solid * .6 ? "dark" : "";
}
