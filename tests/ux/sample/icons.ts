/** The pictures in the sample repositories. */
/** The apps of a workspace at its real size, see seed-many.ts. */
export const manyApps = ["almanach", "backstube", "bergfunk", "dorfladen", "eisstock", "fahrplan", "heuriger", "imkerei", "jausenbox", "liftkarte", "marktplatz", "nachtzug", "postkutsche", "rodelbahn", "skischule", "wanderkarte"];

/** Shapes on a 64 by 64 canvas, drawn in white. */
const shapes: Record<string, string> = {
  hofladen: '<path d="M14 28h36l-5 22a4 4 0 0 1-4 3H23a4 4 0 0 1-4-3Z"/><path d="M21 28c0-16 22-16 22 0" fill="none" stroke="#fff" stroke-width="4.5"/>',
  gipfelbuch: '<path d="M8 50 26 20l9 14 6-8 15 24Z"/><circle cx="45" cy="17" r="5"/>',
  werkstatt: '<circle cx="21" cy="40" r="10" fill="none" stroke="#fff" stroke-width="4.5"/><circle cx="44" cy="40" r="10" fill="none" stroke="#fff" stroke-width="4.5"/><path d="m21 40 8-18h13M29 27l15 13" fill="none" stroke="#fff" stroke-width="4"/>',
  kellerkino: '<path d="M12 18h40v28H12z"/><path d="m28 25 12 7-12 7Z" fill="#3d2b56"/>',
  stammtisch: '<path d="M18 18h22v32H18z"/><path d="M40 25h7v16h-7" fill="none" stroke="#fff" stroke-width="4.5"/>',
  almanach: '<path d="M14 14h36v36H14z"/><path d="M14 25h36" stroke="#275d8c" stroke-width="4"/>',
  backstube: '<path d="M12 34c0-20 40-20 40 0v12H12Z"/>',
  bergfunk: '<path d="M32 28v24M20 16c-7 8-7 16 0 24M44 16c7 8 7 16 0 24" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round"/><circle cx="32" cy="27" r="5"/>',
  dorfladen: '<path d="m10 30 22-18 22 18v20H10Z"/>',
  eisstock: '<ellipse cx="32" cy="44" rx="20" ry="8"/><path d="M32 42V16h10" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round"/>',
  fahrplan: '<circle cx="32" cy="32" r="19" fill="none" stroke="#fff" stroke-width="5"/><path d="M32 21v12l8 5" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round"/>',
  heuriger: '<circle cx="24" cy="26" r="6"/><circle cx="38" cy="26" r="6"/><circle cx="31" cy="37" r="6"/><circle cx="31" cy="50" r="5"/><circle cx="17" cy="37" r="0"/>',
  imkerei: '<path d="m32 10 19 11v22L32 54 13 43V21Z"/>',
  liftkarte: '<path d="M10 18 54 10M32 14v12" stroke="#fff" stroke-width="4"/><path d="M18 26h28v24H18z"/>',
  nachtzug: '<path d="M42 38A17 17 0 1 1 28 14a14 14 0 0 0 14 24Z"/>',
  postkutsche: '<path d="M10 18h44v28H10z"/><path d="m10 18 22 16 22-16" fill="none" stroke="#8c6d1f" stroke-width="4"/>',
  rodelbahn: '<path d="M12 44h36c6 0 6-8 0-8M18 44V30h26v14" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round"/>',
  skischule: '<path d="m16 48 26-34M26 50l26-34" stroke="#fff" stroke-width="5" stroke-linecap="round"/>',
};
const colors = ["#2f7d4f", "#275d8c", "#a3472f", "#3d2b56", "#8c6d1f", "#1f7a7a", "#8a2f55", "#4a5568"];

/** An icon for a sample app. A few have none, as in real life. */
export function iconOf(app: string): string | undefined {
  const shape = shapes[app];
  if (!shape) return;
  const color = colors[Object.keys(shapes).indexOf(app) % colors.length];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="${color}"/><g fill="#fff">${shape}</g></svg>`;
}

/** What else lies around in a repository. */
export const otherPictures = (app: string): Record<string, string> => ({
  "docs/screenshot-start.svg": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 100"><rect width="160" height="100" fill="#eef1f4"/><rect x="10" y="10" width="60" height="8" fill="#18202f"/><rect x="10" y="28" width="140" height="60" fill="#cfd6df"/></svg>`,
  "public/illustrations/empty.svg": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 90"><circle cx="60" cy="45" r="32" fill="#f3c13a"/><path d="M45 52q15 14 30 0" stroke="#18202f" stroke-width="4" fill="none"/></svg>`,
  "public/logo-black.svg": iconOf(app)!.replace(/fill="#[0-9a-f]{6}"\/><g/, 'fill="#18202f"/><g'),
  "src/assets/broken.png": "This is not a picture.",
});
