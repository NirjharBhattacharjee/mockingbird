/** Bun bundles an imported picture and gives its address. */
declare module "*.svg" {
  const url: string;
  export default url;
}
