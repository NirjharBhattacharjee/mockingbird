/** Bun bundles an imported picture and gives its address. */
declare module "*.png" {
  const url: string;
  export default url;
}
