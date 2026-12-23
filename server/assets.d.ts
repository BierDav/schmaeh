/** A file next to the code; importing it gives its path. */
declare module "*.wasm" {
  const path: string;
  export default path;
}
